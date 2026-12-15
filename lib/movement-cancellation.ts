import { Prisma } from '@prisma/client'
import type { PrismaClient, Unit } from '@prisma/client'
import { formatQuantityWithUnit } from '@/lib/format'
import { prisma } from '@/lib/prisma'
import { getMovementBalance, lockProductRows, MovementOperationError, withMovementWriteTransaction } from '@/lib/movement-operations'
import { decreaseStockFromLot, increaseStockToSource } from '@/lib/inventory-lots'

export type CancellationInput = {
	movementId: string
	adminId: string
	reason: string
	allowWorkshop?: boolean
}

function invertMovementType(type: 'INCOME' | 'EXPENSE') {
	return type === 'INCOME' ? 'EXPENSE' : 'INCOME'
}

function insufficientBalance(balance: Prisma.Decimal, unit: Unit) {
	return `Недостаточно остатка. Доступно: ${formatQuantityWithUnit(balance.toString(), unit)}`
}

export async function cancelMovementInTransaction(tx: Prisma.TransactionClient, input: CancellationInput) {
	if (!input.reason.trim()) throw new MovementOperationError('Укажите причину отмены', 400)
	const author = await tx.user.findUnique({ where: { id: input.adminId }, select: { role: true } })
	if (author?.role !== 'ADMIN') throw new MovementOperationError('Нет доступа', 403)

		const initialMovement = await tx.movement.findUnique({
			where: { id: input.movementId },
			select: { id: true, productId: true, inventoryLotId: true, unallocatedStockId: true },
		})
		if (!initialMovement) throw new MovementOperationError('Операция не найдена', 404)

		const lockedProducts = await lockProductRows(tx, [initialMovement.productId])
		if (lockedProducts.length !== 1) throw new MovementOperationError('Товар не найден', 404)

		const original = await tx.movement.findUnique({
			where: { id: input.movementId },
			include: { product: { select: { unit: true } } },
		})
		if (!original) throw new MovementOperationError('Операция не найдена', 404)
		if (original.productId !== initialMovement.productId) {
			throw new MovementOperationError('Операция изменилась во время запроса. Повторите действие', 409)
		}
		if (original.type === 'ADJUSTMENT') {
			throw new MovementOperationError('Корректировку остатка нельзя отменить этим действием', 409)
		}
		if (original.source === 'LEGACY' || original.source === 'INITIAL_IMPORT') {
			throw new MovementOperationError('Эту операцию нельзя отменить', 409)
		}
		if (original.source === 'WORKSHOP' && !input.allowWorkshop) {
			throw new MovementOperationError('Складское списание производственной карточки отменяется вместе с карточкой', 409)
		}

		const [usedAsOriginal, usedAsReversal, previousReplacement] = await Promise.all([
			tx.movementCorrection.findUnique({ where: { originalMovementId: original.id }, select: { id: true } }),
			tx.movementCorrection.findUnique({ where: { reversalMovementId: original.id }, select: { id: true } }),
			tx.movementCorrection.findUnique({ where: { replacementMovementId: original.id }, select: { id: true } }),
		])
		if (usedAsOriginal) throw new MovementOperationError('Эта операция уже отменена', 409)
		if (usedAsReversal) throw new MovementOperationError('Компенсационные операции нельзя отменять', 409)
		if (original.source === 'CORRECTION' && !previousReplacement) {
			throw new MovementOperationError('Компенсационные операции нельзя отменять', 409)
		}
		if (original.source === 'MANUAL' && previousReplacement) {
			throw new MovementOperationError('Связь операции с предыдущей коррекцией некорректна', 409)
		}

		const balance = await getMovementBalance(tx, original.productId)
		const reversalType = invertMovementType(original.type)
		if (reversalType === 'EXPENSE' && original.quantity.greaterThan(balance)) {
			throw new MovementOperationError(insufficientBalance(balance, original.product.unit), 409)
		}
		const allocation = reversalType === 'EXPENSE'
			? await decreaseStockFromLot(tx, {
				productId: original.productId,
				inventoryLotId: original.inventoryLotId,
				unallocated: !original.inventoryLotId,
				quantity: original.quantity,
			})
			: await increaseStockToSource(tx, {
				productId: original.productId,
				inventoryLotId: original.inventoryLotId,
				unallocatedStockId: original.unallocatedStockId,
				quantity: original.quantity,
			})

		const now = new Date()
		const reversal = await tx.movement.create({
			data: {
				type: reversalType,
				source: 'CORRECTION',
				productId: original.productId,
				quantity: original.quantity,
				batch: original.batch,
				expiryDate: original.expiryDate,
				inventoryLotId: allocation.inventoryLotId,
				unallocatedStockId: allocation.unallocatedStockId,
				comment: 'Корректировка ошибочной операции',
				userId: input.adminId,
				createdAt: now,
			},
		})

		return tx.movementCorrection.create({
			data: {
				originalMovementId: original.id,
				reversalMovementId: reversal.id,
				replacementMovementId: null,
				action: 'CANCEL',
				reason: input.reason,
				authorId: input.adminId,
				createdAt: now,
			},
			include: {
				originalMovement: true,
				reversalMovement: true,
				replacementMovement: true,
			},
		})
}

export async function createMovementCancellation(input: CancellationInput, client: Pick<PrismaClient, '$transaction'> = prisma) {
	return withMovementWriteTransaction((tx) => cancelMovementInTransaction(tx, input), client)
}
