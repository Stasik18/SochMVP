import { Prisma } from '@prisma/client'
import type { WorkshopMovementDayStatus, WorkshopMovementRow } from '@prisma/client'
import { calculateWorkshopRow, calculateWorkshopTotals, type WorkshopRowInput } from '@/lib/workshop-calculations'
import { isTongueProductName } from '@/lib/workshop-product-name'
import { lockProductRows } from '@/lib/movement-operations'
import { prisma } from '@/lib/prisma'

export const workshopDayInclude = {
	createdBy: { select: { id: true, name: true } },
	confirmedBy: { select: { id: true, name: true } },
	rows: {
		include: {
			product: true,
			producedProduct: true,
			legacyProduct: true,
			lotAllocations: {
				include: {
					inventoryLot: { include: { receiptMovement: { select: { createdAt: true } } } },
					unallocatedStock: true,
				},
				orderBy: { createdAt: 'asc' },
			},
		},
		orderBy: { rowNumber: 'asc' },
	},
	audits: { include: { author: { select: { id: true, name: true } } }, orderBy: { createdAt: 'desc' } },
} satisfies Prisma.WorkshopMovementDayInclude

export type WorkshopDayRecord = Prisma.WorkshopMovementDayGetPayload<{ include: typeof workshopDayInclude }>
export type WorkshopTx = Prisma.TransactionClient

export async function createWorkshopDayForDate(
	tx: Pick<WorkshopTx, 'workshopMovementDay'>,
	input: { date: Date; createdById: string },
) {
	const existing = await tx.workshopMovementDay.findFirst({
		where: { date: input.date, status: { not: 'CANCELLED' } },
		select: { id: true },
	})
	if (existing) throw new WorkshopOperationError('Действующая карточка за эту дату уже существует', 409)
	try {
		return await tx.workshopMovementDay.create({ data: input })
	} catch (error) {
		// The partial PostgreSQL unique index is authoritative for concurrent requests.
		if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
			throw new WorkshopOperationError('Действующая карточка за эту дату уже существует', 409)
		}
		throw error
	}
}

export class WorkshopOperationError extends Error {
	constructor(message: string, readonly status: number) {
		super(message)
		this.name = 'WorkshopOperationError'
	}
}

export async function lockWorkshopDay(tx: WorkshopTx, id: string) {
	const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
		SELECT "id" FROM "WorkshopMovementDay" WHERE "id" = ${id} FOR UPDATE
	`)
	if (!locked.length) return null
	return tx.workshopMovementDay.findUnique({ where: { id }, include: workshopDayInclude })
}

export async function lockWorkshopCatalogProduct(tx: WorkshopTx, id: string) {
	return (await lockProductRows(tx, [id])).length > 0
}

export function workshopRowProductName(row: { product: { name: string } | null; legacyProduct: { name: string } | null }) {
	return row.product?.name ?? row.legacyProduct?.name ?? 'Неизвестная продукция'
}

export async function getWorkshopDay(id: string) {
	return prisma.workshopMovementDay.findUnique({ where: { id }, include: workshopDayInclude })
}

export function assertWorkshopEditor(status: WorkshopMovementDayStatus, role: string) {
	if (role === 'VIEWER') throw new WorkshopOperationError('Нет доступа', 403)
	if (status === 'CANCELLED') throw new WorkshopOperationError('Отменённую карточку нельзя изменять', 409)
	if (status !== 'DRAFT' && role !== 'ADMIN') {
		throw new WorkshopOperationError('Подтверждённую карточку может редактировать только администратор', 403)
	}
	if (!['DRAFT', 'REVIEW_REQUIRED', 'CONFIRMED'].includes(status)) {
		throw new WorkshopOperationError('Недопустимый статус карточки', 409)
	}
}

export type ParsedWorkshopRow = {
	productId: string
	producedProductId: string | null
	inputGross: Prisma.Decimal | null
	tareWeight: Prisma.Decimal | null
	injectorGross: Prisma.Decimal | null
	injectorNet: Prisma.Decimal | null
	massageGross: Prisma.Decimal | null
	inputNet: Prisma.Decimal
	massageNet: Prisma.Decimal | null
}

const decimalFields = ['inputGross', 'tareWeight', 'injectorGross', 'inputNet', 'injectorNet', 'massageGross', 'massageNet'] as const

export function matchesWorkshopRowRequest(
	existing: Pick<WorkshopMovementRow, 'productId' | 'producedProductId' | (typeof decimalFields)[number]>,
	values: ParsedWorkshopRow,
) {
	if (existing.productId !== values.productId || existing.producedProductId !== values.producedProductId) return false
	return decimalFields.every((field) => {
		const actual = existing[field]
		const requested = values[field]
		return actual === null ? requested === null : requested !== null && actual.equals(requested)
	})
}

const decimalPattern = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/

function parseWeight(value: unknown, label: string) {
	if (typeof value !== 'string' || !decimalPattern.test(value.trim())) {
		throw new WorkshopOperationError(`Проверьте поле «${label}»: допустимо неотрицательное число до 3 знаков после запятой`, 400)
	}
	return new Prisma.Decimal(value.trim())
}

export function parseWorkshopRowInput(
	body: Record<string, unknown>,
	product: { id: string; name: string },
	legacy?: Pick<ParsedWorkshopRow, 'inputNet' | 'injectorGross' | 'injectorNet' | 'massageNet'>,
): ParsedWorkshopRow {
	const parsed: ParsedWorkshopRow = {
		productId: product.id,
		producedProductId: typeof body.producedProductId === 'string' && body.producedProductId ? body.producedProductId : null,
		inputGross: null,
		tareWeight: null,
		injectorGross: null,
		injectorNet: null,
		massageGross: null,
		inputNet: new Prisma.Decimal(0),
		massageNet: null,
	}
	const optionalWeight = (field: string, label: string) =>
		body[field] == null || body[field] === '' ? null : parseWeight(body[field], label)
	parsed.inputGross = optionalWeight('inputGross', 'Грязный вес входа')
	parsed.tareWeight = optionalWeight('tareWeight', 'Вес рикши')
	parsed.injectorGross = isTongueProductName(product.name)
		? legacy?.injectorGross ?? null
		: Object.hasOwn(body, 'injectorGross')
			? optionalWeight('injectorGross', 'Грязный вес после инъектора')
			: legacy?.injectorGross ?? null
	parsed.massageGross = optionalWeight('massageGross', 'Грязный вес после массажёра')
	const derive = (gross: Prisma.Decimal | null, oldValue: Prisma.Decimal | null | undefined, field: string) => {
		if (gross === null) return oldValue ?? null
		if (parsed.tareWeight === null) {
			throw new WorkshopOperationError(`Укажите рикшу для расчёта поля «${field}»`, 400)
		}
		const clean = gross.minus(parsed.tareWeight)
		if (clean.lte(0)) throw new WorkshopOperationError(`Поле «${field}» должно быть больше нуля`, 400)
		return clean
	}
	if (parsed.inputGross !== null || parsed.tareWeight !== null) {
		if (parsed.inputGross === null || parsed.tareWeight === null) {
			throw new WorkshopOperationError('Для расчёта чистого входа укажите грязный вход и рикшу', 400)
		}
		parsed.inputNet = derive(parsed.inputGross, null, 'Чистый вход') as Prisma.Decimal
	} else if (isTongueProductName(product.name) && body.inputNet != null && body.inputNet !== '') {
		parsed.inputNet = parseWeight(body.inputNet, 'Чистый вход')
		if (parsed.inputNet.lte(0)) throw new WorkshopOperationError('Поле «Чистый вход» должно быть больше нуля', 400)
	} else if (legacy?.inputNet) {
		parsed.inputNet = legacy.inputNet
	} else {
		throw new WorkshopOperationError('Укажите грязный вход и рикшу для расчёта чистого входа', 400)
	}
	parsed.injectorNet = isTongueProductName(product.name)
		? legacy?.injectorNet ?? null
		: derive(parsed.injectorGross, legacy?.injectorNet, 'Чистый вес после инъектора')
	parsed.massageNet = parsed.massageGross === null && isTongueProductName(product.name) && body.massageNet != null && body.massageNet !== ''
		? parseWeight(body.massageNet, 'Чистый выход массажёра')
		: derive(parsed.massageGross, legacy?.massageNet, 'Чистый вес после массажёра')
	if (isTongueProductName(product.name) && parsed.massageNet?.lte(0)) {
		throw new WorkshopOperationError('Чистый выход массажёра должен быть больше нуля', 400)
	}
	const input: WorkshopRowInput = { ...parsed, productName: product.name }
	calculateWorkshopRow(input)
	return parsed
}

export function workshopDaySnapshot(day: WorkshopDayRecord) {
	return day.rows.map((row) => ({
		id: row.id,
		rowNumber: row.rowNumber,
		productId: row.productId,
		producedProductId: row.producedProductId,
		productName: workshopRowProductName(row),
		producedProductName: row.producedProduct?.name ?? null,
		inputGross: row.inputGross?.toString() ?? null,
		tareWeight: row.tareWeight?.toString() ?? null,
		injectorGross: row.injectorGross?.toString() ?? null,
		injectorNet: row.injectorNet?.toString() ?? null,
		massageGross: row.massageGross?.toString() ?? null,
		inputNet: row.inputNet?.toString() ?? null,
		massageNet: row.massageNet?.toString() ?? null,
		lotAllocationSkipped: row.lotAllocationSkipped,
		allocations: row.lotAllocations.map((allocation) => ({
			id: allocation.id,
			inventoryLotId: allocation.inventoryLotId,
			unallocatedStockId: allocation.unallocatedStockId,
			lotNumber: allocation.inventoryLot?.number ?? null,
			quantity: allocation.quantity.toString(),
			movementId: allocation.movementId,
		})),
	})) satisfies Prisma.InputJsonArray
}

export async function refreshWorkshopDayAfterMutation(
	tx: WorkshopTx,
	dayBefore: WorkshopDayRecord,
	authorId: string,
	auditAction: 'ROW_ADDED' | 'ROW_UPDATED' | 'ROW_DELETED',
	reason?: string,
	clientRequestId?: string,
) {
	let status = dayBefore.status
	if (dayBefore.status === 'CONFIRMED') {
		await tx.workshopMovementDay.update({
			where: { id: dayBefore.id },
			data: { status: 'REVIEW_REQUIRED', confirmedById: null, confirmedAt: null },
		})
		status = 'REVIEW_REQUIRED'
	}
	const after = await tx.workshopMovementDay.findUnique({ where: { id: dayBefore.id }, include: workshopDayInclude })
	if (!after) throw new WorkshopOperationError('Карточка не найдена', 404)
	await tx.workshopMovementAudit.create({
		data: {
			dayId: dayBefore.id,
			authorId,
			action: dayBefore.status !== 'DRAFT' ? 'CONFIRMED_EDIT' : auditAction,
			reason,
			clientRequestId,
			before: { status: dayBefore.status, rows: workshopDaySnapshot(dayBefore) } as Prisma.InputJsonValue,
			after: { status, rows: workshopDaySnapshot(after) } as Prisma.InputJsonValue,
		},
	})
	return after
}

export function workshopDayView(day: WorkshopDayRecord, includeAudit = true) {
	const inputs: WorkshopRowInput[] = day.rows.map((row) => ({
		productId: row.productId ?? `legacy:${row.legacyProductId}`,
		productName: workshopRowProductName(row),
		inputGross: row.inputGross,
		tareWeight: row.tareWeight,
		injectorGross: row.injectorGross,
		injectorNet: row.injectorNet,
		massageGross: row.massageGross,
		inputNet: row.inputNet,
		massageNet: row.massageNet,
	}))
	const results = day.rows.map((row, index) => ({
		row,
		calculation: calculateWorkshopRow(inputs[index]),
	}))
	const totals = calculateWorkshopTotals(inputs)
	const overallInputNet = totals.reduce((sum, total) => sum.plus(total.inputNet), new Prisma.Decimal(0))
	const overallMassageNet = totals.reduce((sum, total) => sum.plus(total.massageNet ?? new Prisma.Decimal(0)), new Prisma.Decimal(0))
	return {
		id: day.id,
		date: day.date.toISOString().slice(0, 10),
		status: day.status,
		createdAt: day.createdAt.toISOString(),
		updatedAt: day.updatedAt.toISOString(),
		confirmedAt: day.confirmedAt?.toISOString() ?? null,
		createdBy: day.createdBy,
		confirmedBy: day.confirmedBy,
		rows: results.map(({ row, calculation }) => ({
			id: row.id,
			rowNumber: row.rowNumber,
			productId: row.productId,
			productName: workshopRowProductName(row),
			producedProductId: row.producedProductId,
			producedProductName: row.producedProduct?.name ?? null,
			inputGross: row.inputGross?.toString() ?? null,
			tareWeight: row.tareWeight?.toString() ?? null,
			injectorGross: row.injectorGross?.toString() ?? null,
			massageGross: row.massageGross?.toString() ?? null,
			inputNet: calculation.inputNet.toString(),
			injectorNet: calculation.injectorNet?.toString() ?? null,
			massageNet: calculation.massageNet?.toString() ?? null,
			lotAllocationSkipped: row.lotAllocationSkipped,
			calculated: {
				inputNet: calculation.inputNet.toFixed(2),
				injectorNet: calculation.injectorNet?.toFixed(2) ?? null,
				massageNet: calculation.massageNet?.toFixed(2) ?? null,
				injectorGrowthPercent: calculation.injectorGrowthPercent?.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) ?? null,
					massageLossPercent: calculation.massageLossPercent?.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) ?? null,
					totalGrowthPercent: calculation.totalGrowthPercent?.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) ?? null,
			},
			allocations: row.lotAllocations.map((allocation) => ({
				id: allocation.id,
				inventoryLotId: allocation.inventoryLotId,
				unallocatedStockId: allocation.unallocatedStockId,
				lotNumber: allocation.inventoryLot?.number ?? null,
				receivedAt: allocation.inventoryLot?.receiptMovement.createdAt.toISOString() ?? null,
				quantity: allocation.quantity.toString(),
				movementId: allocation.movementId,
			})),
		})),
		totals: totals.map((total) => ({
			productId: total.productId,
			productName: total.productName,
			inputGross: total.inputGross?.toFixed(2) ?? null,
			tareWeight: total.tareWeight?.toFixed(2) ?? null,
			inputNet: total.inputNet.toFixed(2),
			injectorGross: total.injectorGross?.toFixed(2) ?? null,
			injectorNet: total.injectorNet?.toFixed(2) ?? null,
			massageGross: total.massageGross?.toFixed(2) ?? null,
			massageNet: total.massageNet?.toFixed(2) ?? null,
			injectorGrowthPercent: total.injectorGrowthPercent?.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) ?? null,
			massageLossPercent: total.massageLossPercent?.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) ?? null,
			totalGrowthPercent: total.totalGrowthPercent?.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) ?? null,
		})),
		overallTotals: {
			inputNet: overallInputNet.toFixed(2),
			massageNet: day.rows.every((row) => results.find((result) => result.row.id === row.id)?.calculation.massageNet !== null)
				? overallMassageNet.toFixed(2) : null,
		},
		audits: includeAudit ? day.audits.map((audit) => ({
			id: audit.id,
			action: audit.action,
			reason: audit.reason,
			createdAt: audit.createdAt.toISOString(),
			author: audit.author,
			before: audit.before,
			after: audit.after,
		})) : [],
	}
}

export type WorkshopDayView = ReturnType<typeof workshopDayView>
