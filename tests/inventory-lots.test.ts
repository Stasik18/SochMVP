import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Prisma } from '@prisma/client'
import { createReceiptWithLot, decreaseStockFromLot, increaseStockToSource } from '../lib/inventory-lots'
import { getIdempotentMovementReplay, matchesMovementRequest } from '../lib/movement-operations'

type Lot = { id: string; productId: string; number: string | null; initialQuantity: Prisma.Decimal; remainingQuantity: Prisma.Decimal; expiryDate: Date | null; receiptMovementId?: string }
type Pool = { id: string; productId: string; quantity: Prisma.Decimal }

function makeStockDb(lots: Lot[], pools: Pool[] = []) {
	const state = { lots: lots.map((lot) => ({ ...lot })), pools: pools.map((pool) => ({ ...pool })) }
	const tx = {
		inventoryLot: {
			findUnique: async ({ where }: { where: { id: string } }) => state.lots.find((lot) => lot.id === where.id) ?? null,
			updateMany: async ({ where, data }: { where: { id: string; productId: string; remainingQuantity: { gte?: Prisma.Decimal; lte?: Prisma.Decimal } }; data: { remainingQuantity: { decrement?: Prisma.Decimal; increment?: Prisma.Decimal } } }) => {
				const lot = state.lots.find((item) => item.id === where.id && item.productId === where.productId)
				if (!lot || (where.remainingQuantity.gte && lot.remainingQuantity.lt(where.remainingQuantity.gte)) || (where.remainingQuantity.lte && lot.remainingQuantity.gt(where.remainingQuantity.lte))) return { count: 0 }
				if (data.remainingQuantity.decrement) lot.remainingQuantity = lot.remainingQuantity.minus(data.remainingQuantity.decrement)
				if (data.remainingQuantity.increment) lot.remainingQuantity = lot.remainingQuantity.plus(data.remainingQuantity.increment)
				return { count: 1 }
			},
		},
		unallocatedStock: {
			findUnique: async ({ where }: { where: { productId: string } }) => state.pools.find((pool) => pool.productId === where.productId) ?? null,
			upsert: async ({ where, create, update }: { where: { productId: string }; create: { productId: string; quantity: Prisma.Decimal }; update: { quantity: { increment: Prisma.Decimal } } }) => {
				let pool = state.pools.find((item) => item.productId === where.productId)
				if (!pool) { pool = { id: `pool-${where.productId}`, productId: create.productId, quantity: new Prisma.Decimal(create.quantity) }; state.pools.push(pool) }
				else if (update.quantity?.increment) pool.quantity = pool.quantity.plus(update.quantity.increment)
				return pool
			},
			updateMany: async ({ where, data }: { where: { id: string; productId: string; quantity: { gte: Prisma.Decimal } }; data: { quantity: { decrement: Prisma.Decimal } } }) => {
				const pool = state.pools.find((item) => item.id === where.id && item.productId === where.productId)
				if (!pool || pool.quantity.lt(where.quantity.gte)) return { count: 0 }
				pool.quantity = pool.quantity.minus(data.quantity.decrement)
				return { count: 1 }
			},
		},
	}
	return { tx: tx as never, state }
}

const lot = (id: string, number: string, remaining: number): Lot => ({
	id, productId: 'ham', number, initialQuantity: new Prisma.Decimal(20), remainingQuantity: new Prisma.Decimal(remaining), expiryDate: null,
})

function makeReceiptDb() {
	const state: { movements: Array<Record<string, unknown> & { id: string }>; lots: Lot[] } = { movements: [], lots: [] }
	let movementId = 0
	let lotId = 0
	const tx = {
		movement: {
			create: async ({ data }: { data: Record<string, unknown> }) => {
				const movement = { ...data, id: `m${++movementId}` }
				state.movements.push(movement)
				return movement
			},
			update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
				const movement = state.movements.find((item) => item.id === where.id)!
				Object.assign(movement, data)
				return movement
			},
		},
		inventoryLot: {
			findUnique: async ({ where }: { where: { productId_number: { productId: string; number: string } } }) => state.lots.find((item) => item.productId === where.productId_number.productId && item.number === where.productId_number.number) ?? null,
			create: async ({ data }: { data: { productId: string; number: string | null; initialQuantity: Prisma.Decimal; remainingQuantity: Prisma.Decimal; expiryDate: Date | null } }) => {
				const created = { ...data, id: `l${++lotId}`, receiptMovementId: state.movements.at(-1)!.id, createdAt: new Date() }
				state.lots.push(created)
				return created
			},
		},
	}
	return { tx: tx as never, state }
}

test('each income creates its own numbered lot linked to its receipt movement', async () => {
	const db = makeReceiptDb()
	const createReceipt = (number: string) => createReceiptWithLot(db.tx, {
		type: 'INCOME', source: 'MANUAL', productId: 'ham', quantity: new Prisma.Decimal(20_000),
		batch: number, expiryDate: null, comment: null, userId: 'admin', clientRequestId: null, createdAt: new Date(),
	}, { number, expiryDate: null })
	const first = await createReceipt('89')
	const second = await createReceipt('90')
	assert.equal(db.state.lots.length, 2)
	assert.notEqual(db.state.lots[0].id, db.state.lots[1].id)
	assert.equal(db.state.lots[0].receiptMovementId, first.id)
	assert.equal(db.state.lots[1].receiptMovementId, second.id)
	assert.equal(db.state.movements[0].inventoryLotId, db.state.lots[0].id)
	assert.equal(db.state.movements[1].inventoryLotId, db.state.lots[1].id)
	assert.equal(db.state.lots.reduce((sum, item) => sum.plus(item.remainingQuantity), new Prisma.Decimal(0)).toString(), '40000')
})

test('duplicate batch number is rejected before creating another receipt movement', async () => {
	const db = makeReceiptDb()
	const createReceipt = () => createReceiptWithLot(db.tx, {
		type: 'INCOME', source: 'MANUAL', productId: 'ham', quantity: new Prisma.Decimal(20),
		batch: '89', expiryDate: null, comment: null, userId: 'admin', clientRequestId: null, createdAt: new Date(),
	}, { number: '89', expiryDate: null })
	await createReceipt()
	await assert.rejects(createReceipt(), /Номер партии уже использован/)
	assert.equal(db.state.movements.length, 1)
	assert.equal(db.state.lots.length, 1)
})

test('separate receipts keep independent balances and consumption only debits the selected lot', async () => {
	const db = makeStockDb([lot('lot89', '89', 20), lot('lot90', '90', 20)])
	const debit = await decreaseStockFromLot(db.tx, { productId: 'ham', inventoryLotId: 'lot89', quantity: '12.500' })
	assert.deepEqual(debit, { inventoryLotId: 'lot89', unallocatedStockId: null })
	assert.equal(db.state.lots.find((item) => item.id === 'lot89')?.remainingQuantity.toString(), '7.5')
	assert.equal(db.state.lots.find((item) => item.id === 'lot90')?.remainingQuantity.toString(), '20')
	assert.equal(db.state.lots.reduce((sum, item) => sum.plus(item.remainingQuantity), new Prisma.Decimal(0)).toString(), '27.5')
})

test('a lot cannot be overdrawn and the other lots do not mask its shortfall', async () => {
	const db = makeStockDb([lot('lot89', '89', 2), lot('lot90', '90', 20)])
	await assert.rejects(decreaseStockFromLot(db.tx, { productId: 'ham', inventoryLotId: 'lot89', quantity: 3 }), /Недостаточно остатка в выбранной партии/)
	assert.equal(db.state.lots[0].remainingQuantity.toString(), '2')
})

test('parallel expenses cannot collectively overdraw one party', async () => {
	const db = makeStockDb([lot('lot89', '89', 20)])
	const results = await Promise.allSettled([
		decreaseStockFromLot(db.tx, { productId: 'ham', inventoryLotId: 'lot89', quantity: 15 }),
		decreaseStockFromLot(db.tx, { productId: 'ham', inventoryLotId: 'lot89', quantity: 15 }),
	])
	assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
	assert.equal(db.state.lots[0].remainingQuantity.toString(), '5')
})

test('legacy stock remains a separate unallocated pool and can be consumed without assigning a fake lot number', async () => {
	const db = makeStockDb([], [{ id: 'legacy-ham', productId: 'ham', quantity: new Prisma.Decimal(6) }])
	const source = await decreaseStockFromLot(db.tx, { productId: 'ham', unallocated: true, quantity: 2 })
	assert.deepEqual(source, { inventoryLotId: null, unallocatedStockId: 'legacy-ham' })
	assert.equal(db.state.pools[0].quantity.toString(), '4')
	await increaseStockToSource(db.tx, { productId: 'ham', unallocatedStockId: 'legacy-ham', quantity: 2 })
	assert.equal(db.state.pools[0].quantity.toString(), '6')
	assert.equal(db.state.lots.length, 0)
})

test('reprocessing a movement request matches its idempotency key and rejects changed values', () => {
	const previous = {
		type: 'INCOME', productId: 'ham', quantity: new Prisma.Decimal('20000'), comment: null,
		batch: '89', expiryDate: null, inventoryLotId: 'lot89', unallocatedStockId: null,
	}
	assert.equal(matchesMovementRequest(previous, {
		type: 'INCOME', productId: 'ham', quantity: new Prisma.Decimal('20000'), batch: '89',
	}), true)
	assert.equal(matchesMovementRequest(previous, {
		type: 'INCOME', productId: 'ham', quantity: new Prisma.Decimal('19000'), batch: '89',
	}), false)
})

test('a repeated movement POST returns the existing movement before another stock mutation', async () => {
	const previous = {
		id: 'receipt89', type: 'INCOME', productId: 'ham', quantity: new Prisma.Decimal(20_000), comment: null,
		batch: '89', expiryDate: null, inventoryLotId: 'lot89', unallocatedStockId: null,
	}
	let reads = 0
	const tx = { movement: { findUnique: async () => { reads += 1; return previous } } } as never
	const replay = await getIdempotentMovementReplay(tx, 'request-key', {
		type: 'INCOME', productId: 'ham', quantity: new Prisma.Decimal(20_000), batch: '89',
	})
	assert.equal(replay?.id, 'receipt89')
	assert.equal(reads, 1)
	await assert.rejects(getIdempotentMovementReplay(tx, 'request-key', {
		type: 'INCOME', productId: 'ham', quantity: new Prisma.Decimal(18_000), batch: '89',
	}), /Ключ запроса уже использован/)
	assert.equal(reads, 2)
})
