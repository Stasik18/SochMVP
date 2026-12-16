import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { cancelMovementInTransaction } from '@/lib/movement-cancellation'
import { decreaseStockFromLot } from '@/lib/inventory-lots'
import { lockProductRows, MovementOperationError } from '@/lib/movement-operations'
import { WorkshopOperationError, type WorkshopDayRecord, type WorkshopTx } from '@/lib/workshop-operations'

export type WorkshopAllocationRequest = {
	kind: 'LOT' | 'UNALLOCATED'
	sourceId: string
	quantity: Prisma.Decimal
}

export type WorkshopAllocationSource = {
	id: string
	kind: 'LOT' | 'UNALLOCATED'
	label: string
	receivedAt: string | null
	availableQuantity: string
}

export function canAssignWorkshopLotAllocations(role: string, status: string) {
	if (status === 'DRAFT') return role !== 'VIEWER'
	if (status === 'REVIEW_REQUIRED' || status === 'CONFIRMED') return role === 'ADMIN'
	return false
}

function sourceKey(source: { inventoryLotId: string | null; unallocatedStockId: string | null }) {
	return source.inventoryLotId ? `LOT:${source.inventoryLotId}` : `UNALLOCATED:${source.unallocatedStockId}`
}

export async function getWorkshopAllocationSources(
	tx: WorkshopTx,
	input: { productId: string; rowId: string },
): Promise<WorkshopAllocationSource[]> {
	const [lots, unallocated, reservations, current] = await Promise.all([
		tx.inventoryLot.findMany({
			where: { productId: input.productId },
			include: { receiptMovement: { select: { createdAt: true } } },
			orderBy: { createdAt: 'asc' },
		}),
		tx.unallocatedStock.findUnique({ where: { productId: input.productId } }),
		tx.workshopMovementRowLotAllocation.findMany({
			where: { productId: input.productId, movementId: null, rowId: { not: input.rowId } },
			select: {
				inventoryLotId: true,
				unallocatedStockId: true,
				quantity: true,
				row: { select: { day: { select: { status: true } } } },
			},
		}),
		tx.workshopMovementRowLotAllocation.findMany({
			where: { rowId: input.rowId },
			select: { inventoryLotId: true, unallocatedStockId: true },
		}),
	])
	const reserved = new Map<string, Prisma.Decimal>()
	for (const allocation of reservations) {
		if (allocation.row.day.status === 'CANCELLED') continue
		const key = sourceKey(allocation)
		reserved.set(key, (reserved.get(key) ?? new Prisma.Decimal(0)).plus(allocation.quantity))
	}
	const currentKeys = new Set(current.map(sourceKey))
	const sources: WorkshopAllocationSource[] = []
	for (const lot of lots) {
		const key = `LOT:${lot.id}`
		if (lot.remainingQuantity.lte(0) && !currentKeys.has(key)) continue
		const available = Prisma.Decimal.max(lot.remainingQuantity.minus(reserved.get(key) ?? 0), 0)
		sources.push({
			id: lot.id,
			kind: 'LOT',
			label: `Партия №${lot.number}`,
			receivedAt: lot.receiptMovement.createdAt.toISOString(),
			availableQuantity: available.toString(),
		})
	}
	if (unallocated && (unallocated.quantity.gt(0) || currentKeys.has(`UNALLOCATED:${unallocated.id}`))) {
		const key = `UNALLOCATED:${unallocated.id}`
		const available = Prisma.Decimal.max(unallocated.quantity.minus(reserved.get(key) ?? 0), 0)
		sources.push({
			id: unallocated.id,
			kind: 'UNALLOCATED',
			label: 'Старый остаток без номера партии',
			receivedAt: null,
			availableQuantity: available.toString(),
		})
	}
	return sources
}

export async function replaceWorkshopRowAllocations(
	tx: WorkshopTx,
	input: { row: { id: string; productId: string; inputNet: Prisma.Decimal }; allocations: WorkshopAllocationRequest[] },
) {
	if (new Set(input.allocations.map((allocation) => `${allocation.kind}:${allocation.sourceId}`)).size !== input.allocations.length) {
		throw new WorkshopOperationError('Один источник указан несколько раз', 400)
	}
	const total = input.allocations.reduce((sum, allocation) => sum.plus(allocation.quantity), new Prisma.Decimal(0))
	if (total.gt(input.row.inputNet)) {
		throw new WorkshopOperationError('Назначенный вес не может превышать чистый вход операции', 400)
	}
	const sources = await getWorkshopAllocationSources(tx, { productId: input.row.productId, rowId: input.row.id })
	const sourceByKey = new Map(sources.map((source) => [`${source.kind}:${source.id}`, source]))
	for (const allocation of input.allocations) {
		if (!allocation.quantity.isFinite() || allocation.quantity.lte(0)) {
			throw new WorkshopOperationError('Вес назначения должен быть больше нуля', 400)
		}
		const source = sourceByKey.get(`${allocation.kind}:${allocation.sourceId}`)
		if (!source) throw new WorkshopOperationError('Партия недоступна для расхода', 409)
		if (allocation.quantity.gt(source.availableQuantity)) {
			throw new WorkshopOperationError(`В источнике «${source.label}» доступно только ${source.availableQuantity} кг`, 409)
		}
	}
	await tx.workshopMovementRowLotAllocation.deleteMany({ where: { rowId: input.row.id } })
	if (input.allocations.length) {
		await tx.workshopMovementRowLotAllocation.createMany({
			data: input.allocations.map((allocation) => ({
				rowId: input.row.id,
				productId: input.row.productId,
				inventoryLotId: allocation.kind === 'LOT' ? allocation.sourceId : null,
				unallocatedStockId: allocation.kind === 'UNALLOCATED' ? allocation.sourceId : null,
				quantity: allocation.quantity,
			})),
		})
	}
	return { total, remaining: input.row.inputNet.minus(total) }
}

export function workshopAllocationTotal(day: WorkshopDayRecord['rows'][number]) {
	return day.lotAllocations.reduce((sum, allocation) => sum.plus(allocation.quantity), new Prisma.Decimal(0))
}

async function reservedByOtherCards(tx: WorkshopTx, dayId: string, sourceId: string, kind: 'LOT' | 'UNALLOCATED') {
	const rows = await tx.workshopMovementRowLotAllocation.findMany({
		where: {
			movementId: null,
			row: { dayId: { not: dayId }, day: { status: { not: 'CANCELLED' } } },
			...(kind === 'LOT' ? { inventoryLotId: sourceId } : { unallocatedStockId: sourceId }),
		},
		select: { quantity: true },
	})
	return rows.reduce((sum, row) => sum.plus(row.quantity), new Prisma.Decimal(0))
}

export async function consumeWorkshopDayAllocations(tx: WorkshopTx, day: WorkshopDayRecord, userId: string) {
	if (day.status === 'CONFIRMED' || day.status === 'CANCELLED') {
		throw new WorkshopOperationError('Эту карточку нельзя повторно списать', 409)
	}
	const rows = day.rows
	const rowsToConsume: typeof rows = []
	for (const row of rows) {
		const consumedCount = row.lotAllocations.filter((allocation) => allocation.movementId).length
		if (row.lotAllocationSkipped) {
			if (consumedCount || row.lotAllocations.length) {
				throw new WorkshopOperationError(`У операции №${row.rowNumber} пропущено распределение, но найдены назначения партий`, 409)
			}
			continue
		}
		if (consumedCount) {
			if (consumedCount !== row.lotAllocations.length) {
				throw new WorkshopOperationError(`У операции №${row.rowNumber} частично проведено складское списание`, 409)
			}
			continue
		}
		rowsToConsume.push(row)
	}
	if (rowsToConsume.some((row) => !row.productId || !row.product || row.product.category !== 'RAW_MATERIAL' || !row.product.isActive)) {
		throw new WorkshopOperationError('В карточке есть строка без активного товара категории «Сырьё»', 409)
	}
	const productIds = [...new Set(rowsToConsume.map((row) => row.productId!))].sort((a, b) => a.localeCompare(b))
	if (productIds.length) {
		const locked = await lockProductRows(tx, productIds)
		if (locked.length !== productIds.length) throw new WorkshopOperationError('Не удалось заблокировать все товары сырья', 409)
		const currentProducts = await tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, category: true, isActive: true } })
		if (currentProducts.length !== productIds.length || currentProducts.some((product) => product.category !== 'RAW_MATERIAL' || !product.isActive)) {
			throw new WorkshopOperationError('Подтверждать можно только активное сырьё из складского справочника', 409)
		}
	}
	for (const row of rowsToConsume) {
		const allocated = workshopAllocationTotal(row)
		if (!allocated.equals(row.inputNet)) {
			throw new WorkshopOperationError(`Распределите чистый вход операции №${row.rowNumber} полностью по партиям сырья`, 409)
		}
	}

	const sourceTotals = new Map<string, { productId: string; sourceId: string; kind: 'LOT' | 'UNALLOCATED'; quantity: Prisma.Decimal }>()
	for (const row of rowsToConsume) for (const allocation of row.lotAllocations) {
		const kind = allocation.inventoryLotId ? 'LOT' : 'UNALLOCATED'
		const sourceId = allocation.inventoryLotId ?? allocation.unallocatedStockId!
		const key = `${kind}:${sourceId}`
		const existing = sourceTotals.get(key)
		if (existing) existing.quantity = existing.quantity.plus(allocation.quantity)
		else sourceTotals.set(key, { productId: row.productId!, sourceId, kind, quantity: allocation.quantity })
	}
	for (const source of sourceTotals.values()) {
		const reserved = await reservedByOtherCards(tx, day.id, source.sourceId, source.kind)
		let sourceQuantity = new Prisma.Decimal(0)
		if (source.kind === 'LOT') {
			const lot = await tx.inventoryLot.findUnique({ where: { id: source.sourceId }, select: { productId: true, remainingQuantity: true } })
			if (lot?.productId === source.productId) sourceQuantity = lot.remainingQuantity
		} else {
			const unallocated = await tx.unallocatedStock.findUnique({ where: { id: source.sourceId }, select: { productId: true, quantity: true } })
			if (unallocated?.productId === source.productId) sourceQuantity = unallocated.quantity
		}
		const available = sourceQuantity.minus(reserved)
		if (available.lt(source.quantity)) {
			throw new WorkshopOperationError('Недостаточно доступного остатка с учётом назначений в других карточках', 409)
		}
	}

	for (const row of rowsToConsume) for (const allocation of row.lotAllocations) {
		const lot = allocation.inventoryLotId
			? await tx.inventoryLot.findUnique({ where: { id: allocation.inventoryLotId }, select: { number: true, expiryDate: true } })
			: null
		const source = await decreaseStockFromLot(tx, {
			productId: row.productId!,
			inventoryLotId: allocation.inventoryLotId,
			unallocated: Boolean(allocation.unallocatedStockId),
			quantity: allocation.quantity,
		})
		const movement = await tx.movement.create({
			data: {
				type: 'EXPENSE',
				source: 'WORKSHOP',
				productId: row.productId!,
				quantity: allocation.quantity,
				batch: lot?.number ?? 'Неизвестная партия',
				expiryDate: lot?.expiryDate ?? null,
				comment: `Списание сырья по производственной карточке ${day.date.toISOString().slice(0, 10)}, операция №${row.rowNumber}`,
				userId,
				clientRequestId: `workshop-allocation-${allocation.id}-${randomUUID()}`,
				inventoryLotId: source.inventoryLotId,
				unallocatedStockId: source.unallocatedStockId,
				createdAt: new Date(),
			},
		})
		await tx.workshopMovementRowLotAllocation.update({ where: { id: allocation.id }, data: { movementId: movement.id } })
	}
}

async function reverseWorkshopDayAllocations(tx: WorkshopTx, day: WorkshopDayRecord, authorId: string, reason: string, clearMovementLinks: boolean) {
	const allocations = day.rows.flatMap((row) => row.lotAllocations.filter((allocation) => allocation.movementId).map((allocation) => ({
		allocationId: allocation.id,
		movementId: allocation.movementId!,
		productId: row.productId!,
	})))
	if (!allocations.length) return
	const productIds = [...new Set(allocations.map((allocation) => allocation.productId))]
	const locked = await lockProductRows(tx, productIds)
	if (locked.length !== productIds.length) throw new MovementOperationError('Не удалось заблокировать товары для возврата сырья', 409)
	for (const allocation of allocations) {
		const existing = await tx.movementCorrection.findUnique({
			where: { originalMovementId: allocation.movementId },
			select: { action: true },
		})
		if (!existing) {
			await cancelMovementInTransaction(tx, {
				movementId: allocation.movementId,
				adminId: authorId,
				reason: `Изменение производственной карточки: ${reason}`,
				allowWorkshop: true,
			})
		} else if (existing.action !== 'CANCEL') {
			throw new WorkshopOperationError('Складское списание связано с другой коррекцией', 409)
		}
		if (clearMovementLinks) {
			await tx.workshopMovementRowLotAllocation.update({ where: { id: allocation.allocationId }, data: { movementId: null } })
		}
	}
}

export function releaseWorkshopDayAllocations(tx: WorkshopTx, day: WorkshopDayRecord, authorId: string, reason: string) {
	return reverseWorkshopDayAllocations(tx, day, authorId, reason, true)
}

export function cancelWorkshopDayAllocations(tx: WorkshopTx, day: WorkshopDayRecord, authorId: string, reason: string) {
	return reverseWorkshopDayAllocations(tx, day, authorId, reason, false)
}
