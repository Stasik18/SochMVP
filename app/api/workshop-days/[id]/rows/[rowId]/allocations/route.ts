import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { prisma } from '@/lib/prisma'
import { withMovementWriteTransaction } from '@/lib/movement-operations'
import {
	WorkshopOperationError,
	lockWorkshopCatalogProduct,
	lockWorkshopDay,
	workshopDayView,
} from '@/lib/workshop-operations'
import {
	canAssignWorkshopLotAllocations,
	getWorkshopAllocationSources,
	replaceWorkshopRowAllocations,
} from '@/lib/workshop-lot-allocations'

const allocationSchema = z.object({
	kind: z.enum(['LOT', 'UNALLOCATED']),
	sourceId: z.string().min(1),
	quantity: z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/),
})
const requestSchema = z.object({
	allocations: z.array(allocationSchema).max(200),
	reason: z.string().trim().max(1000).optional(),
}).strict()

function allocationSnapshot(row: { lotAllocations: Array<{
	id: string
	inventoryLotId: string | null
	unallocatedStockId: string | null
	quantity: Prisma.Decimal
	movementId: string | null
	inventoryLot: { number: string } | null
}> }) {
	return row.lotAllocations.map((allocation) => ({
		id: allocation.id,
		lotNumber: allocation.inventoryLot?.number ?? null,
		inventoryLotId: allocation.inventoryLotId,
		unallocatedStockId: allocation.unallocatedStockId,
		quantity: allocation.quantity.toString(),
		movementId: allocation.movementId,
	}))
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; rowId: string }> }) {
	const user = await getCurrentUser()
	if (!user) return noWorkshopAccess(user)
	const { id, rowId } = await params
	try {
		const day = await prisma.workshopMovementDay.findUnique({
			where: { id },
			include: { rows: { include: { product: true, legacyProduct: true, lotAllocations: { include: { inventoryLot: true, unallocatedStock: true } } } } },
		})
		if (!day) throw new WorkshopOperationError('Карточка не найдена', 404)
		const row = day.rows.find((item) => item.id === rowId)
		if (!row) throw new WorkshopOperationError('Строка не найдена', 404)
		const sources = row.productId
			? await prisma.$transaction((tx) => getWorkshopAllocationSources(tx, { productId: row.productId!, rowId }))
			: []
		const hasConsumedAllocations = day.rows.some((item) => item.lotAllocations.some((allocation) => allocation.movementId))
		return NextResponse.json({
			sources,
			allocations: row.lotAllocations.map((allocation) => ({
				kind: allocation.inventoryLotId ? 'LOT' : 'UNALLOCATED',
				sourceId: allocation.inventoryLotId ?? allocation.unallocatedStockId,
				quantity: allocation.quantity.toString(),
			})),
			canEdit: canAssignWorkshopLotAllocations(user.role, day.status)
				&& !row.lotAllocations.some((allocation) => allocation.movementId)
				&& !(day.status === 'CONFIRMED' && hasConsumedAllocations),
		})
	} catch (error) {
		return workshopErrorResponse(error)
	}
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string; rowId: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER') return noWorkshopAccess(user)
	const parsed = requestSchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Проверьте распределение партий' }, { status: 400 })
	const { id, rowId } = await params
	try {
		const result = await withMovementWriteTransaction(async (tx) => {
			const before = await lockWorkshopDay(tx, id)
			if (!before) throw new WorkshopOperationError('Карточка не найдена', 404)
			if (!canAssignWorkshopLotAllocations(user.role, before.status)) throw new WorkshopOperationError('Нет доступа к назначению партий этой карточки', 403)
			if (before.status === 'CONFIRMED') {
				if (user.role !== 'ADMIN') throw new WorkshopOperationError('Старые подтверждённые карточки может изменять только администратор', 403)
				if (before.rows.some((row) => row.lotAllocations.some((allocation) => allocation.movementId))) {
					throw new WorkshopOperationError('Партии уже списаны складским движением; сначала карточку нужно безопасно пересмотреть', 409)
				}
			}
			if (before.status !== 'DRAFT' && !parsed.data.reason) {
				throw new WorkshopOperationError('Укажите причину назначения или изменения партий', 400)
			}
			const row = before.rows.find((item) => item.id === rowId)
			if (!row) throw new WorkshopOperationError('Строка не найдена', 404)
			if (row.lotAllocations.some((allocation) => allocation.movementId)) {
				throw new WorkshopOperationError('Распределение операции со списанием сырья изменить нельзя', 409)
			}
			if (!row.productId || !row.product) throw new WorkshopOperationError('Старую строку без связи с сырьём нельзя назначить партии автоматически', 409)
			const productId = row.productId
			if (!(await lockWorkshopCatalogProduct(tx, productId))) throw new WorkshopOperationError('Товар сырья не найден', 404)
			const product = await tx.product.findUnique({ where: { id: productId }, select: { category: true, isActive: true } })
			if (product?.category !== 'RAW_MATERIAL' || !product.isActive) throw new WorkshopOperationError('Назначать можно только активное сырьё', 409)
			const allocations = parsed.data.allocations.map((allocation) => ({ ...allocation, quantity: new Prisma.Decimal(allocation.quantity) }))
			const totals = await replaceWorkshopRowAllocations(tx, { row: { id: row.id, productId, inputNet: row.inputNet }, allocations })
			await tx.workshopMovementRow.update({ where: { id: rowId }, data: { lotAllocationSkipped: false } })
			const updated = await lockWorkshopDay(tx, id)
			if (!updated) throw new WorkshopOperationError('Карточка не найдена', 404)
			const updatedRow = updated.rows.find((item) => item.id === rowId)
			if (!updatedRow) throw new WorkshopOperationError('Строка не найдена', 404)
			await tx.workshopMovementAudit.create({
				data: {
					dayId: id,
					authorId: user.id,
					action: 'LOT_ALLOCATION_ASSIGNED',
					reason: parsed.data.reason || null,
					before: { rowId, allocations: allocationSnapshot(row) } as Prisma.InputJsonValue,
					after: { rowId, allocations: allocationSnapshot(updatedRow), allocatedQuantity: totals.total.toString(), unallocatedQuantity: totals.remaining.toString() } as Prisma.InputJsonValue,
				},
			})
			return { day: updated, sources: await getWorkshopAllocationSources(tx, { productId, rowId }) }
		}, prisma)
		return NextResponse.json({ day: workshopDayView(result.day), sources: result.sources })
	} catch (error) {
		return workshopErrorResponse(error)
	}
}
