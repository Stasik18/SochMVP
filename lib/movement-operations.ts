import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'

type BalanceMovement = { type: 'INCOME' | 'EXPENSE' | 'ADJUSTMENT'; quantity: Prisma.Decimal | number | string }

export function calculateMovementBalance(movements: BalanceMovement[]) {
	return movements.reduce((balance, movement) => {
		const quantity = new Prisma.Decimal(movement.quantity)
		if (movement.type === 'INCOME') return balance.plus(quantity)
		if (movement.type === 'EXPENSE') return balance.minus(quantity)
		return balance.plus(quantity)
	}, new Prisma.Decimal(0))
}

export class MovementOperationError extends Error {
	constructor(message: string, readonly status: number) {
		super(message)
		this.name = 'MovementOperationError'
	}
}

export function matchesMovementRequest(
	previous: {
		type: string
		productId: string
		quantity: Prisma.Decimal
		comment: string | null
		batch: string | null
		expiryDate: Date | null
		inventoryLotId: string | null
		unallocatedStockId: string | null
	},
	requested: {
		type: 'INCOME' | 'EXPENSE'
		productId: string
		quantity: Prisma.Decimal
		comment?: string | null
		batch?: string | null
		expiryDate?: string | null
		inventoryLotId?: string | null
		useUnallocatedStock?: boolean
	},
) {
	if (previous.type !== requested.type || previous.productId !== requested.productId
		|| !previous.quantity.equals(requested.quantity) || previous.comment !== (requested.comment?.trim() || null)) return false
	if (requested.type === 'INCOME') {
		const expiry = requested.expiryDate ? new Date(`${requested.expiryDate}T00:00:00.000Z`) : null
		return previous.batch === (requested.batch?.trim() || null)
			&& (previous.expiryDate?.getTime() ?? null) === (expiry?.getTime() ?? null)
	}
	if (requested.inventoryLotId) return previous.inventoryLotId === requested.inventoryLotId
	if (requested.useUnallocatedStock || requested.batch === 'Неизвестная партия') return previous.unallocatedStockId !== null
	if (!requested.batch) return false
	return previous.inventoryLotId !== null && previous.batch === requested.batch.trim()
}

export async function getIdempotentMovementReplay(
	tx: Pick<Prisma.TransactionClient, 'movement'>,
	clientRequestId: string | undefined,
	requested: Parameters<typeof matchesMovementRequest>[1],
) {
	if (!clientRequestId) return null
	const previous = await tx.movement.findUnique({ where: { clientRequestId } })
	if (!previous) return null
	if (!matchesMovementRequest(previous, requested)) {
		throw new MovementOperationError('Ключ запроса уже использован для другой операции', 409)
	}
	return previous
}

export async function lockProductRows(tx: Prisma.TransactionClient, productIds: string[]) {
	const ids = [...new Set(productIds)].sort()
	if (ids.length === 0) return []
	return tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
		SELECT "id" FROM "Product"
		WHERE "id" IN (${Prisma.join(ids)})
		ORDER BY "id"
		FOR UPDATE
	`)
}

export async function getMovementBalance(tx: Prisma.TransactionClient, productId: string) {
	const movements = await tx.movement.findMany({
		where: { productId },
		select: { type: true, quantity: true },
	})
	return calculateMovementBalance(movements)
}

function isRetryableTransactionError(error: unknown) {
	return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034'
}

/**
 * Product row locks serialize every regular movement write for the same product.
 * READ COMMITTED then gives the balance query a fresh snapshot after a lock wait.
 */
export async function withMovementWriteTransaction<T>(
	work: (tx: Prisma.TransactionClient) => Promise<T>,
	client: Pick<PrismaClient, '$transaction'>,
) {
	const attempts = 3
	for (let attempt = 1; ; attempt += 1) {
		try {
			return await client.$transaction(work, {
				isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
				maxWait: 10_000,
				timeout: 20_000,
			})
		} catch (error) {
			if (!isRetryableTransactionError(error) || attempt >= attempts) throw error
			await new Promise((resolve) => setTimeout(resolve, attempt * 25))
		}
	}
}

export function getMovementTransactionFailure(error: unknown) {
	if (error instanceof Prisma.PrismaClientKnownRequestError) {
		switch (error.code) {
			case 'P2002':
				return { status: 409, message: 'Операция уже обработана или запись конфликтует с существующими данными' }
			case 'P2034':
				return { status: 409, message: 'Транзакция отменена из-за параллельного изменения. Повторите запрос' }
			case 'P2028':
				return { status: 503, message: 'Не удалось подтвердить результат операции. Проверьте историю перед повтором' }
			case 'P2024':
				return { status: 503, message: 'Склад временно занят. Операция не подтверждена; проверьте историю перед повтором' }
			case 'P2025':
				return { status: 404, message: 'Связанная запись не найдена. Данные могли измениться' }
		}
	}
	return { status: 500, message: 'Не удалось выполнить операцию. Проверьте историю перед повтором' }
}
