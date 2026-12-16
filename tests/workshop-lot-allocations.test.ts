import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Prisma } from '@prisma/client'
import {
	canAssignWorkshopLotAllocations,
	consumeWorkshopDayAllocations,
	getWorkshopAllocationSources,
	replaceWorkshopRowAllocations,
} from '../lib/workshop-lot-allocations'

const decimal = (value: string | number) => new Prisma.Decimal(value)

test('allocation permissions allow draft edits and reserve confirmed history edits for ADMIN', () => {
	assert.equal(canAssignWorkshopLotAllocations('STOREKEEPER', 'DRAFT'), true)
	assert.equal(canAssignWorkshopLotAllocations('VIEWER', 'DRAFT'), false)
	assert.equal(canAssignWorkshopLotAllocations('ADMIN', 'CONFIRMED'), true)
	assert.equal(canAssignWorkshopLotAllocations('STOREKEEPER', 'CONFIRMED'), false)
	assert.equal(canAssignWorkshopLotAllocations('ADMIN', 'CANCELLED'), false)
})

test('available sources subtract active reservations and expose the old pool without inventing a lot number', async () => {
	const tx = {
		inventoryLot: { findMany: async () => [{
			id: 'lot-1', number: '89', remainingQuantity: decimal(20),
			receiptMovement: { createdAt: new Date('2026-12-01T10:00:00Z') },
		}] },
		unallocatedStock: { findUnique: async () => ({ id: 'legacy-stock', quantity: decimal(5) }) },
		workshopMovementRowLotAllocation: {
			findMany: async ({ where }: { where: { rowId?: string | { not: string } } }) => typeof where.rowId === 'object'
				? [
					{ inventoryLotId: 'lot-1', unallocatedStockId: null, quantity: decimal(4), row: { day: { status: 'DRAFT' } } },
					{ inventoryLotId: null, unallocatedStockId: 'legacy-stock', quantity: decimal(2), row: { day: { status: 'CANCELLED' } } },
				]
				: [],
		},
	} as never
	const sources = await getWorkshopAllocationSources(tx, { productId: 'p1', rowId: 'current-row' })
	assert.deepEqual(sources.map((source) => [source.kind, source.label, source.availableQuantity]), [
		['LOT', 'Партия №89', '16'],
		['UNALLOCATED', 'Старый остаток без номера партии', '5'],
	])
})

test('manual allocation across multiple lots records reservations without changing stock', async () => {
	const lotBalances = new Map([['lot-1', decimal(7)], ['lot-2', decimal(9)]])
	const saved: Array<Record<string, unknown>> = []
	const tx = {
		inventoryLot: { findMany: async () => [...lotBalances].map(([id, remainingQuantity]) => ({
			id, number: id === 'lot-1' ? '89' : '90', remainingQuantity,
			receiptMovement: { createdAt: new Date('2026-12-01T10:00:00Z') },
		})) },
		unallocatedStock: { findUnique: async () => null },
		workshopMovementRowLotAllocation: {
			findMany: async () => [],
			deleteMany: async () => ({ count: saved.length }),
			createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => { saved.push(...data); return { count: data.length } },
		},
	} as never
	const result = await replaceWorkshopRowAllocations(tx, {
		row: { id: 'row-1', productId: 'p1', inputNet: decimal(10) },
		allocations: [
			{ kind: 'LOT', sourceId: 'lot-1', quantity: decimal(4) },
			{ kind: 'LOT', sourceId: 'lot-2', quantity: decimal(6) },
		],
	})
	assert.equal(result.total.toString(), '10')
	assert.equal(result.remaining.toString(), '0')
	assert.equal(saved.length, 2)
	assert.equal(lotBalances.get('lot-1')?.toString(), '7')
	assert.equal(lotBalances.get('lot-2')?.toString(), '9')
})

function makeConsumptionTx(initialLots: Array<{ id: string; number: string; balance: number }>) {
	const lots = new Map(initialLots.map((lot) => [lot.id, {
		id: lot.id, productId: 'p1', number: lot.number, expiryDate: null,
		remainingQuantity: decimal(lot.balance),
	}]))
	const createdMovements: Array<Record<string, unknown>> = []
	const tx = {
		$queryRaw: async () => [{ id: 'p1' }],
		product: { findMany: async () => [{ id: 'p1', category: 'RAW_MATERIAL', isActive: true }] },
		workshopMovementRowLotAllocation: {
			findMany: async () => [],
			update: async () => ({}),
		},
		inventoryLot: {
			findUnique: async ({ where }: { where: { id: string } }) => lots.get(where.id) ?? null,
			updateMany: async ({ where, data }: { where: { id: string; productId: string; remainingQuantity: { gte: Prisma.Decimal } }; data: { remainingQuantity: { decrement: Prisma.Decimal } } }) => {
				const lot = lots.get(where.id)
				if (!lot || lot.productId !== where.productId || lot.remainingQuantity.lt(where.remainingQuantity.gte)) return { count: 0 }
				lot.remainingQuantity = lot.remainingQuantity.minus(data.remainingQuantity.decrement)
				return { count: 1 }
			},
		},
		unallocatedStock: { findUnique: async () => null },
		movement: { create: async ({ data }: { data: Record<string, unknown> }) => {
			const movement = { id: `m-${createdMovements.length + 1}`, ...data }
			createdMovements.push(movement)
			return movement
		} },
	} as never
	return { tx, lots, createdMovements }
}

function workshopDay(allocations: Array<{ id: string; inventoryLotId: string; quantity: number }>, status = 'DRAFT') {
	return {
		id: 'day-1', date: new Date('2026-12-01T00:00:00Z'), status,
		rows: [{
			id: 'row-1', rowNumber: 1, productId: 'p1', product: { category: 'RAW_MATERIAL', isActive: true },
			inputNet: decimal(allocations.reduce((sum, allocation) => sum + allocation.quantity, 0)),
			lotAllocations: allocations.map((allocation) => ({
				id: allocation.id, inventoryLotId: allocation.inventoryLotId, unallocatedStockId: null,
				quantity: decimal(allocation.quantity), movementId: null,
			})),
		}],
	} as never
}

test('confirmation spends exact quantities from each assigned lot and creates linked WORKSHOP movements', async () => {
	const db = makeConsumptionTx([{ id: 'lot-1', number: '89', balance: 7 }, { id: 'lot-2', number: '90', balance: 9 }])
	await consumeWorkshopDayAllocations(db.tx, workshopDay([
		{ id: 'allocation-1', inventoryLotId: 'lot-1', quantity: 4 },
		{ id: 'allocation-2', inventoryLotId: 'lot-2', quantity: 6 },
	]), 'user-1')
	assert.equal(db.lots.get('lot-1')?.remainingQuantity.toString(), '3')
	assert.equal(db.lots.get('lot-2')?.remainingQuantity.toString(), '3')
	assert.equal(db.createdMovements.length, 2)
	assert.deepEqual(db.createdMovements.map((movement) => [movement.type, movement.source, movement.inventoryLotId, String(movement.quantity)]), [
		['EXPENSE', 'WORKSHOP', 'lot-1', '4'],
		['EXPENSE', 'WORKSHOP', 'lot-2', '6'],
	])
})

test('reconfirmation preserves already consumed rows and only spends newly allocated rows', async () => {
	const db = makeConsumptionTx([
		{ id: 'lot-old', number: '89', balance: 0 },
		{ id: 'lot-new', number: '90', balance: 8 },
	])
	const day = {
		id: 'day-1', date: new Date('2026-12-01T00:00:00Z'), status: 'REVIEW_REQUIRED',
		rows: [
			{
				id: 'row-old', rowNumber: 1, productId: 'p1', product: { category: 'RAW_MATERIAL', isActive: true },
				inputNet: decimal(5), lotAllocationSkipped: false,
				lotAllocations: [{ id: 'old-allocation', inventoryLotId: 'lot-old', unallocatedStockId: null, quantity: decimal(5), movementId: 'already-posted' }],
			},
			{
				id: 'row-new', rowNumber: 2, productId: 'p1', product: { category: 'RAW_MATERIAL', isActive: true },
				inputNet: decimal(6), lotAllocationSkipped: false,
				lotAllocations: [{ id: 'new-allocation', inventoryLotId: 'lot-new', unallocatedStockId: null, quantity: decimal(6), movementId: null }],
			},
		],
	} as never

	await consumeWorkshopDayAllocations(db.tx, day, 'user-1')
	assert.equal(db.lots.get('lot-old')?.remainingQuantity.toString(), '0')
	assert.equal(db.lots.get('lot-new')?.remainingQuantity.toString(), '2')
	assert.equal(db.createdMovements.length, 1)
	assert.equal(db.createdMovements[0].inventoryLotId, 'lot-new')
})

test('skipping lot allocation on multiple rows preserves posted stock and creates no movements', async () => {
	const db = makeConsumptionTx([{ id: 'lot-old', number: '89', balance: 0 }])
	const day = {
		id: 'day-1', date: new Date('2026-12-01T00:00:00Z'), status: 'REVIEW_REQUIRED',
		rows: [
			{
				id: 'row-old', rowNumber: 1, productId: 'p1', product: { category: 'RAW_MATERIAL', isActive: true },
				inputNet: decimal(5), lotAllocationSkipped: false,
				lotAllocations: [{ id: 'old-allocation', inventoryLotId: 'lot-old', unallocatedStockId: null, quantity: decimal(5), movementId: 'already-posted' }],
			},
			{
				id: 'row-new', rowNumber: 2, productId: 'p1', product: { category: 'RAW_MATERIAL', isActive: true },
				inputNet: decimal(6), lotAllocationSkipped: true, lotAllocations: [],
			},
			{
				id: 'row-newer', rowNumber: 3, productId: 'p1', product: { category: 'RAW_MATERIAL', isActive: true },
				inputNet: decimal(7), lotAllocationSkipped: true, lotAllocations: [],
			},
		],
	} as never

	await consumeWorkshopDayAllocations(db.tx, day, 'user-1')
	assert.equal(db.lots.get('lot-old')?.remainingQuantity.toString(), '0')
	assert.equal(db.createdMovements.length, 0)
})

test('confirmation rolls back before writes when an assigned lot no longer has enough stock', async () => {
	const db = makeConsumptionTx([{ id: 'lot-1', number: '89', balance: 2 }])
	await assert.rejects(consumeWorkshopDayAllocations(db.tx, workshopDay([
		{ id: 'allocation-1', inventoryLotId: 'lot-1', quantity: 3 },
	]), 'user-1'), /Недостаточно доступного остатка/)
	assert.equal(db.lots.get('lot-1')?.remainingQuantity.toString(), '2')
	assert.equal(db.createdMovements.length, 0)
})

test('a confirmed card cannot be consumed a second time', async () => {
	const db = makeConsumptionTx([])
	await assert.rejects(consumeWorkshopDayAllocations(db.tx, workshopDay([], 'CONFIRMED'), 'user-1'), /нельзя повторно списать/)
	assert.equal(db.createdMovements.length, 0)
})
