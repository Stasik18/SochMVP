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
	withMovementWriteTransaction,
} from '@/lib/movement-operations'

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
	expiryDate: z.string().optional().nullable(),
	comment: z.string().max(500).optional().nullable(),
})

export async function POST(request: Request) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER')
		return NextResponse.json({ error: 'Нет доступа' }, { status: 403 })
	const parsed = schema.safeParse(await request.json().catch(() => null))
	if (!parsed.success)
		return NextResponse.json({ error: 'Проверь заполнение формы' }, { status: 400 })
	const data = parsed.data
	const batch = data.batch?.trim() || (data.type === 'EXPENSE' ? UNKNOWN_BATCH : null)
	try {
		const movement = await withMovementWriteTransaction(async (tx) => {
			const lockedProducts = await lockProductRows(tx, [data.productId])
			if (lockedProducts.length !== 1) throw new MovementOperationError('Товар не найден', 404)
			const product = await tx.product.findUnique({ where: { id: data.productId } })
			if (!product || !product.isActive) throw new MovementOperationError('Товар не найден', 404)

			if (data.type === 'EXPENSE') {
				if (batch && batch !== UNKNOWN_BATCH) {
					const receivedBatch = await tx.movement.findFirst({
						where: { productId: data.productId, type: 'INCOME', batch },
						select: { id: true },
					})
					if (!receivedBatch)
						throw new MovementOperationError(
							'Выберите партию из списка или укажите неизвестную партию',
							400,
						)
				}
				const balance = await getMovementBalance(tx, data.productId)
				const quantity = new Prisma.Decimal(data.quantity)
				if (quantity.greaterThan(balance)) {
					throw new MovementOperationError(
						`Недостаточно остатка. Доступно: ${balance.toFixed(3)} ${product.unit === 'KG' ? 'кг' : 'шт.'}`,
						409,
					)
				}
			}

			return tx.movement.create({
				data: {
					type: data.type,
					source: 'MANUAL',
					productId: data.productId,
					quantity: data.quantity,
					batch,
					expiryDate: data.expiryDate ? new Date(`${data.expiryDate}T00:00:00.000Z`) : null,
					comment: data.comment || null,
					userId: user.id,
					// Provide the instant explicitly so a timezone-less PostgreSQL default cannot shift it.
					createdAt: new Date(),
				},
			})
		}, prisma)
		return NextResponse.json({ movement })
	} catch (error) {
		if (error instanceof MovementOperationError)
			return NextResponse.json({ error: error.message }, { status: error.status })
		const failure = getMovementTransactionFailure(error)
		return NextResponse.json({ error: failure.message }, { status: failure.status })
	}
}
