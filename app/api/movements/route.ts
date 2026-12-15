import { NextResponse } from 'next/server'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { getCurrentUser } from '@/lib/auth'
import { UNKNOWN_BATCH } from '@/lib/format'
import { prisma } from '@/lib/prisma'
import {
	getMovementBalance,
	getMovementTransactionFailure,
	lockProductRows,
	MovementOperationError,
	getIdempotentMovementReplay,
	withMovementWriteTransaction,
} from '@/lib/movement-operations'
import { createReceiptWithLot, decreaseStockFromLot } from '@/lib/inventory-lots'

const schema = z.object({
	type: z.enum(['INCOME', 'EXPENSE']),
	productId: z.string().min(1),
	quantity: z.coerce
		.number()
		.finite()
		.positive()
		.max(100000000)
		.refine((value) => Number(value.toFixed(3)) === value),
	batch: z.string().max(80).optional().nullable(),
	clientRequestId: z.string().uuid(),
	inventoryLotId: z.string().optional().nullable(),
	useUnallocatedStock: z.boolean().optional(),
	expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
	comment: z.string().max(500).optional().nullable(),
}).superRefine((value, context) => {
	if (value.type === 'INCOME' && !value.batch?.trim()) {
		context.addIssue({ code: 'custom', path: ['batch'], message: 'Укажите номер новой партии' })
	}
})

export async function POST(request: Request) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER')
		return NextResponse.json({ error: 'Нет доступа' }, { status: 403 })
	const parsed = schema.safeParse(await request.json().catch(() => null))
	if (!parsed.success)
		return NextResponse.json({ error: 'Проверь заполнение формы' }, { status: 400 })
	const data = parsed.data
	if (data.expiryDate) {
		const expiry = new Date(`${data.expiryDate}T00:00:00.000Z`)
		if (!Number.isFinite(expiry.getTime()) || expiry.toISOString().slice(0, 10) !== data.expiryDate) {
			return NextResponse.json({ error: 'Укажите существующую дату срока годности' }, { status: 400 })
		}
	}
	const requestedBatch = data.batch?.trim() || null
	try {
		const result = await withMovementWriteTransaction(async (tx) => {
			const lockedProducts = await lockProductRows(tx, [data.productId])
			if (lockedProducts.length !== 1) throw new MovementOperationError('Товар не найден', 404)
			const product = await tx.product.findUnique({ where: { id: data.productId } })
			if (!product) throw new MovementOperationError('Товар не найден', 404)
			const quantity = new Prisma.Decimal(String(data.quantity))

			const previous = await getIdempotentMovementReplay(tx, data.clientRequestId, {
				...data, quantity, comment: data.comment, batch: requestedBatch,
			})
			if (previous) return { movement: previous, replayed: true }
			if (!product.isActive) throw new MovementOperationError('Товар не найден', 404)

			if (data.type === 'EXPENSE') {
				const balance = await getMovementBalance(tx, data.productId)
				if (quantity.greaterThan(balance)) {
					throw new MovementOperationError(
						`Недостаточно остатка. Доступно: ${balance.toFixed(3)} ${product.unit === 'KG' ? 'кг' : 'шт.'}`,
						409,
					)
				}
				let inventoryLotId = data.inventoryLotId?.trim() || null
				const unallocated = data.useUnallocatedStock === true || (!inventoryLotId && requestedBatch === UNKNOWN_BATCH)
				let batch = UNKNOWN_BATCH
				let expiryDate: Date | null = null
				if (inventoryLotId) {
					const selectedLot = await tx.inventoryLot.findUnique({ where: { id: inventoryLotId } })
					if (!selectedLot || selectedLot.productId !== data.productId) throw new MovementOperationError('Партия не найдена для этого товара', 404)
					batch = selectedLot.number ?? UNKNOWN_BATCH
					expiryDate = selectedLot.expiryDate
				} else if (!unallocated && requestedBatch) {
					const selectedLot = await tx.inventoryLot.findUnique({ where: { productId_number: { productId: data.productId, number: requestedBatch } } })
					if (!selectedLot) throw new MovementOperationError('Выберите существующую партию товара', 400)
					inventoryLotId = selectedLot.id
					batch = selectedLot.number ?? UNKNOWN_BATCH
					expiryDate = selectedLot.expiryDate
				}
				const allocation = await decreaseStockFromLot(tx, {
					productId: data.productId,
					inventoryLotId,
					unallocated,
					quantity,
				})
				return {
					movement: await tx.movement.create({
						data: {
							type: data.type,
							source: 'MANUAL',
							productId: data.productId,
							quantity,
							batch,
							expiryDate,
							comment: data.comment?.trim() || null,
							userId: user.id,
							clientRequestId: data.clientRequestId,
							inventoryLotId: allocation.inventoryLotId,
							unallocatedStockId: allocation.unallocatedStockId,
							createdAt: new Date(),
						},
					}),
					replayed: false,
				}
			}

			const expiryDate = data.expiryDate ? new Date(`${data.expiryDate}T00:00:00.000Z`) : null
			const movement = await createReceiptWithLot(tx, {
					type: data.type,
					source: 'MANUAL',
					productId: data.productId,
					quantity: data.quantity,
					batch: requestedBatch,
					expiryDate,
					comment: data.comment?.trim() || null,
					userId: user.id,
					clientRequestId: data.clientRequestId,
					// Provide the instant explicitly so a timezone-less PostgreSQL default cannot shift it.
					createdAt: new Date(),
			}, { number: requestedBatch!, expiryDate })
			return { movement, replayed: false }
		}, prisma)
		return NextResponse.json(result, { status: result.replayed ? 200 : 201 })
	} catch (error) {
		if (error instanceof MovementOperationError)
			return NextResponse.json({ error: error.message }, { status: error.status })
		const failure = getMovementTransactionFailure(error)
		return NextResponse.json({ error: failure.message }, { status: failure.status })
	}
}
