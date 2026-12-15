import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import { MovementOperationError } from '@/lib/movement-operations'

type StockTx = Pick<Prisma.TransactionClient, 'inventoryLot' | 'unallocatedStock'>
type StockSource = { inventoryLotId: string | null; unallocatedStockId: string | null }
type ReceiptMovementData = Pick<Prisma.MovementUncheckedCreateInput,
	'type' | 'source' | 'productId' | 'quantity' | 'batch' | 'expiryDate' | 'comment' | 'userId' | 'clientRequestId' | 'createdAt'
>

function amount(value: Prisma.Decimal | string | number) {
	const result = new Prisma.Decimal(value)
	if (!result.isFinite() || result.lte(0)) throw new MovementOperationError('Количество должно быть больше нуля', 400)
	return result
}

export async function getAvailableLotOptions(client: Pick<PrismaClient, '$transaction'>, productIds: string[]) {
	return client.$transaction(async (tx) => {
		const [lots, unallocated] = await Promise.all([
			tx.inventoryLot.findMany({
				where: { productId: { in: productIds }, remainingQuantity: { gt: 0 } },
				select: { id: true, productId: true, number: true, remainingQuantity: true, createdAt: true, expiryDate: true },
				orderBy: [{ productId: 'asc' }, { createdAt: 'asc' }],
			}),
			tx.unallocatedStock.findMany({
				where: { productId: { in: productIds }, quantity: { gt: 0 } },
				select: { id: true, productId: true, quantity: true },
			}),
		])
		return { lots, unallocated }
	})
}

export async function createReceiptWithLot(
	tx: Prisma.TransactionClient,
	data: ReceiptMovementData,
	lot: { number: string; expiryDate: Date | null },
) {
	if (data.type !== 'INCOME') throw new MovementOperationError('Партию можно создать только для приходного движения', 400)
	const quantity = amount(data.quantity.toString())
	if (await tx.inventoryLot.findUnique({
		where: { productId_number: { productId: data.productId, number: lot.number } }, select: { id: true },
	})) throw new MovementOperationError('Номер партии уже использован для этого товара', 409)
	const receipt = await tx.movement.create({ data })
	const createdLot = await tx.inventoryLot.create({
		data: {
			productId: data.productId,
			number: lot.number,
			receiptMovementId: receipt.id,
			initialQuantity: quantity,
			remainingQuantity: quantity,
			expiryDate: lot.expiryDate,
		},
	})
	return tx.movement.update({ where: { id: receipt.id }, data: { inventoryLotId: createdLot.id } })
}

export async function decreaseStockFromLot(
	tx: StockTx,
	input: { productId: string; inventoryLotId?: string | null; unallocated?: boolean; quantity: Prisma.Decimal | string | number },
): Promise<StockSource> {
	const quantity = amount(input.quantity)
	if (input.inventoryLotId && input.unallocated) throw new MovementOperationError('Выберите одну партию для расхода', 400)
	if (input.inventoryLotId) {
		const lot = await tx.inventoryLot.findUnique({ where: { id: input.inventoryLotId } })
		if (!lot || lot.productId !== input.productId) throw new MovementOperationError('Партия не найдена для этого товара', 404)
		if (lot.remainingQuantity.lt(quantity)) throw new MovementOperationError('Недостаточно остатка в выбранной партии', 409)
		const updated = await tx.inventoryLot.updateMany({
			where: { id: lot.id, productId: input.productId, remainingQuantity: { gte: quantity } },
			data: { remainingQuantity: { decrement: quantity } },
		})
		if (updated.count !== 1) throw new MovementOperationError('Остаток партии изменился. Обновите страницу и повторите расход', 409)
		return { inventoryLotId: lot.id, unallocatedStockId: null }
	}
	if (!input.unallocated) throw new MovementOperationError('Выберите партию для расхода', 400)
	const pool = await tx.unallocatedStock.findUnique({ where: { productId: input.productId } })
	if (!pool || pool.quantity.lt(quantity)) throw new MovementOperationError('Недостаточно остатка без установленной партии', 409)
	const updated = await tx.unallocatedStock.updateMany({
		where: { id: pool.id, productId: input.productId, quantity: { gte: quantity } },
		data: { quantity: { decrement: quantity } },
	})
	if (updated.count !== 1) throw new MovementOperationError('Нераспределённый остаток изменился. Обновите страницу и повторите расход', 409)
	return { inventoryLotId: null, unallocatedStockId: pool.id }
}

export async function increaseStockToSource(
	tx: StockTx,
	input: { productId: string; inventoryLotId?: string | null; unallocatedStockId?: string | null; quantity: Prisma.Decimal | string | number },
): Promise<StockSource> {
	const quantity = amount(input.quantity)
	if (input.inventoryLotId && input.unallocatedStockId) throw new MovementOperationError('Источник партии указан неоднозначно', 409)
	if (input.inventoryLotId) {
		const lot = await tx.inventoryLot.findUnique({ where: { id: input.inventoryLotId } })
		if (!lot || lot.productId !== input.productId) throw new MovementOperationError('Партия для обратного движения не найдена', 409)
		const maximumBeforeIncrease = lot.initialQuantity.minus(quantity)
		if (maximumBeforeIncrease.isNegative() || lot.remainingQuantity.gt(maximumBeforeIncrease)) {
			throw new MovementOperationError('Обратное движение превысит остаток поступившей партии', 409)
		}
		const updated = await tx.inventoryLot.updateMany({
			where: { id: lot.id, productId: input.productId, remainingQuantity: { lte: maximumBeforeIncrease } },
			data: { remainingQuantity: { increment: quantity } },
		})
		if (updated.count !== 1) throw new MovementOperationError('Остаток партии изменился. Обновите страницу и повторите действие', 409)
		return { inventoryLotId: lot.id, unallocatedStockId: null }
	}
	const pool = await tx.unallocatedStock.upsert({
		where: { productId: input.productId },
		create: { productId: input.productId, quantity },
		update: { quantity: { increment: quantity } },
	})
	if (input.unallocatedStockId && pool.id !== input.unallocatedStockId) {
		throw new MovementOperationError('Нераспределённый остаток для обратного движения изменился', 409)
	}
	return { inventoryLotId: null, unallocatedStockId: pool.id }
}
