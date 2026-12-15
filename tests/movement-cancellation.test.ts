import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Prisma } from '@prisma/client'
import { createMovementCancellation } from '../lib/movement-cancellation'
import { handleMovementCancellation } from '../lib/movement-cancellation-route'
import { getMovementTransactionFailure, withMovementWriteTransaction } from '../lib/movement-operations'

type TestMovement = {
	id: string
	type: 'INCOME' | 'EXPENSE' | 'ADJUSTMENT'
	source: 'MANUAL' | 'LEGACY' | 'INITIAL_IMPORT' | 'CORRECTION' | 'WORKSHOP'
	productId: string
	quantity: Prisma.Decimal
	batch: string | null
	expiryDate: Date | null
	comment: string | null
	userId: string
	createdAt: Date
	clientRequestId: string | null
	inventoryLotId: string | null
	unallocatedStockId: string | null
}
type TestLot = { id: string; productId: string; number: string | null; initialQuantity: Prisma.Decimal; remainingQuantity: Prisma.Decimal; expiryDate: Date | null }
type TestPool = { id: string; productId: string; quantity: Prisma.Decimal }

type TestState = {
	movements: TestMovement[]
	products: Map<string, { id: string; unit: 'KG' | 'PCS' | 'ROLL' | 'PACK'; isActive: boolean }>
	corrections: Array<Record<string, unknown> & { originalMovementId: string; reversalMovementId: string; replacementMovementId: string | null }>
	lots: TestLot[]
	unallocated: TestPool[]
}

function makeMovement(id: string, type: TestMovement['type'], quantity: number, overrides: Partial<TestMovement> = {}): TestMovement {
	return {
		id, type, source: 'MANUAL', productId: 'p1', quantity: new Prisma.Decimal(quantity),
		batch: null, expiryDate: null, comment: null, userId: 'u1', createdAt: new Date('2026-12-08T10:00:00Z'),
		clientRequestId: null, inventoryLotId: null, unallocatedStockId: null,
		...overrides,
	}
}

function makeDatabase(options: { movements?: TestMovement[]; corrections?: TestState['corrections']; lots?: TestLot[]; failAudit?: boolean } = {}) {
	let state: TestState = {
		movements: options.movements ? [...options.movements] : [],
		products: new Map([
			['p1', { id: 'p1', unit: 'KG', isActive: true }],
			['p2', { id: 'p2', unit: 'PCS', isActive: true }],
			['p3', { id: 'p3', unit: 'ROLL', isActive: true }],
			['p4', { id: 'p4', unit: 'PACK', isActive: true }],
		]),
		corrections: options.corrections ? [...options.corrections] : [],
		lots: options.lots?.map((item) => ({ ...item })) ?? [],
		unallocated: [],
	}
	for (const product of state.products.values()) {
		const balance = state.movements.filter((item) => item.productId === product.id).reduce((sum, item) => {
			const quantity = new Prisma.Decimal(item.quantity)
			return item.type === 'EXPENSE' ? sum.minus(quantity) : sum.plus(quantity)
		}, new Prisma.Decimal(0))
		const allocated = state.lots.filter((lot) => lot.productId === product.id).reduce((sum, lot) => sum.plus(lot.remainingQuantity), new Prisma.Decimal(0))
		const legacyBalance = balance.minus(allocated)
		if (!legacyBalance.isZero()) state.unallocated.push({ id: `legacy-${product.id}`, productId: product.id, quantity: legacyBalance })
	}
	let nextId = 1
	let queue = Promise.resolve()
	const client = {
		$transaction: async (work: (tx: unknown) => Promise<unknown>, transactionOptions: { isolationLevel?: string }) => {
			assert.equal(transactionOptions.isolationLevel, 'ReadCommitted')
			let release!: () => void
			const previous = queue
			queue = new Promise<void>((resolve) => { release = resolve })
			await previous
			const draft: TestState = {
				movements: state.movements.map((item) => ({ ...item, quantity: new Prisma.Decimal(item.quantity) })),
				products: new Map(state.products),
				corrections: state.corrections.map((item) => ({ ...item })),
				lots: state.lots.map((item) => ({ ...item, initialQuantity: new Prisma.Decimal(item.initialQuantity), remainingQuantity: new Prisma.Decimal(item.remainingQuantity) })),
				unallocated: state.unallocated.map((item) => ({ ...item, quantity: new Prisma.Decimal(item.quantity) })),
			}
			const tx = {
				$queryRaw: async (query: unknown) => {
					const ids = (query as { values?: unknown[] }).values?.filter((value): value is string => typeof value === 'string') ?? []
					return ids.filter((id) => draft.products.has(id)).map((id) => ({ id }))
				},
				product: {
					findUnique: async ({ where }: { where: { id: string } }) => draft.products.get(where.id) ?? null,
				},
				user: {
					findUnique: async ({ where }: { where: { id: string } }) => where.id === 'admin1' ? { role: 'ADMIN' } : null,
				},
				movement: {
					findUnique: async ({ where, include }: { where: { id?: string; clientRequestId?: string | null }; include?: unknown }) => {
						const movement = draft.movements.find((item) => where.id ? item.id === where.id : item.clientRequestId === where.clientRequestId)
						if (!movement) return null
						return include ? { ...movement, product: { unit: draft.products.get(movement.productId)?.unit } } : movement
					},
					findMany: async ({ where }: { where: { productId: string } }) => draft.movements.filter((item) => item.productId === where.productId),
					create: async ({ data }: { data: Omit<TestMovement, 'id'> }) => {
						const movement = { ...data, id: `m${nextId++}`, quantity: new Prisma.Decimal(data.quantity) } as TestMovement
						draft.movements.push(movement)
						return movement
					},
				},
				inventoryLot: {
					findUnique: async ({ where }: { where: { id: string } }) => draft.lots.find((item) => item.id === where.id) ?? null,
					updateMany: async ({ where, data }: { where: { id: string; productId: string; remainingQuantity?: { gte?: Prisma.Decimal; lte?: Prisma.Decimal } }; data: { remainingQuantity: { decrement?: Prisma.Decimal; increment?: Prisma.Decimal } } }) => {
						const lot = draft.lots.find((item) => item.id === where.id && item.productId === where.productId)
						if (!lot || (where.remainingQuantity?.gte && lot.remainingQuantity.lt(where.remainingQuantity.gte)) || (where.remainingQuantity?.lte && lot.remainingQuantity.gt(where.remainingQuantity.lte))) return { count: 0 }
						if (data.remainingQuantity.decrement) lot.remainingQuantity = lot.remainingQuantity.minus(data.remainingQuantity.decrement)
						if (data.remainingQuantity.increment) lot.remainingQuantity = lot.remainingQuantity.plus(data.remainingQuantity.increment)
						return { count: 1 }
					},
				},
				unallocatedStock: {
					findUnique: async ({ where }: { where: { productId: string } }) => draft.unallocated.find((item) => item.productId === where.productId) ?? null,
					upsert: async ({ where, create, update }: { where: { productId: string }; create: { productId: string; quantity: Prisma.Decimal }; update: { quantity: { increment: Prisma.Decimal } } }) => {
						let pool = draft.unallocated.find((item) => item.productId === where.productId)
						if (!pool) { pool = { id: `legacy-${where.productId}`, productId: create.productId, quantity: new Prisma.Decimal(create.quantity) }; draft.unallocated.push(pool) }
						else if (update.quantity?.increment) pool.quantity = pool.quantity.plus(update.quantity.increment)
						return pool
					},
					updateMany: async ({ where, data }: { where: { id: string; productId: string; quantity: { gte: Prisma.Decimal } }; data: { quantity: { decrement: Prisma.Decimal } } }) => {
						const pool = draft.unallocated.find((item) => item.id === where.id && item.productId === where.productId)
						if (!pool || pool.quantity.lt(where.quantity.gte)) return { count: 0 }
						pool.quantity = pool.quantity.minus(data.quantity.decrement)
						return { count: 1 }
					},
				},
				movementCorrection: {
					findUnique: async ({ where }: { where: Record<string, string> }) => {
						const match = draft.corrections.find((correction) => Object.entries(where).every(([key, value]) => correction[key] === value))
						return match ? { id: String(match.id ?? 'correction') } : null
					},
					create: async ({ data }: { data: TestState['corrections'][number] }) => {
						if (options.failAudit) throw new Error('injected audit failure')
						if (draft.corrections.some((item) => item.originalMovementId === data.originalMovementId)) throw new Error('duplicate correction')
						const correction = { ...data, id: `c${draft.corrections.length + 1}` }
						draft.corrections.push(correction)
						return {
							...correction,
							originalMovement: draft.movements.find((item) => item.id === correction.originalMovementId),
							reversalMovement: draft.movements.find((item) => item.id === correction.reversalMovementId),
							replacementMovement: draft.movements.find((item) => item.id === correction.replacementMovementId) ?? null,
						}
					},
				},
			}
			try {
				const result = await work(tx)
				state = draft
				return result
			} finally {
				release()
			}
		},
	}
	return {
		client: client as never,
		snapshot: () => state,
	}
}

const cancel = (client: never, movementId: string) => createMovementCancellation({
	reason: 'Причина отмены', movementId, adminId: 'admin1',
}, client)

test('cancels INCOME with an opposite EXPENSE and cancellation audit', async () => {
	const db = makeDatabase({ movements: [makeMovement('income', 'INCOME', 8)] })
	const record = await cancel(db.client, 'income') as { action: string; authorId: string; reason: string; createdAt: Date; replacementMovementId: string | null; reversalMovement: TestMovement }
	assert.equal(record.action, 'CANCEL')
	assert.equal(record.replacementMovementId, null)
	assert.equal(record.authorId, 'admin1')
	assert.equal(record.reason, 'Причина отмены')
	assert.ok(record.createdAt instanceof Date)
	assert.equal(record.reversalMovement.type, 'EXPENSE')
	assert.equal(record.reversalMovement.source, 'CORRECTION')
	assert.equal(record.reversalMovement.comment, 'Корректировка ошибочной операции')
	assert.equal(db.snapshot().movements[0].id, 'income')
	assert.equal(db.snapshot().movements[0].type, 'INCOME')
	assert.equal(db.snapshot().movements[0].quantity.toString(), '8')
	assert.equal(db.snapshot().corrections.length, 1)
})

test('cancels EXPENSE with an opposite INCOME', async () => {
	const db = makeDatabase({ movements: [makeMovement('income', 'INCOME', 10), makeMovement('expense', 'EXPENSE', 4)] })
	const record = await cancel(db.client, 'expense') as { reversalMovement: TestMovement }
	assert.equal(record.reversalMovement.type, 'INCOME')
	assert.equal(record.reversalMovement.quantity.toString(), '4')
})

test('cancellation of a lot receipt decreases that exact lot', async () => {
	const db = makeDatabase({
		movements: [makeMovement('receipt89', 'INCOME', 20, { batch: '89', inventoryLotId: 'lot89' })],
		lots: [{ id: 'lot89', productId: 'p1', number: '89', initialQuantity: new Prisma.Decimal(20), remainingQuantity: new Prisma.Decimal(20), expiryDate: null }],
	})
	const record = await cancel(db.client, 'receipt89') as { reversalMovement: TestMovement }
	assert.equal(record.reversalMovement.inventoryLotId, 'lot89')
	assert.equal(db.snapshot().lots[0].remainingQuantity.toString(), '0')
})

test('cancellation of a lot expense restores the exact lot', async () => {
	const db = makeDatabase({
		movements: [
			makeMovement('receipt89', 'INCOME', 20, { batch: '89', inventoryLotId: 'lot89' }),
			makeMovement('issue', 'EXPENSE', 5, { batch: '89', inventoryLotId: 'lot89' }),
		],
		lots: [{ id: 'lot89', productId: 'p1', number: '89', initialQuantity: new Prisma.Decimal(20), remainingQuantity: new Prisma.Decimal(15), expiryDate: null }],
	})
	const record = await cancel(db.client, 'issue') as { reversalMovement: TestMovement }
	assert.equal(record.reversalMovement.inventoryLotId, 'lot89')
	assert.equal(db.snapshot().lots[0].remainingQuantity.toString(), '20')
})

test('workshop stock movements can only be cancelled by the workshop card transaction', async () => {
	const db = makeDatabase({
		movements: [
			makeMovement('receipt', 'INCOME', 10, { inventoryLotId: 'lot-89', batch: '89' }),
			makeMovement('workshop-issue', 'EXPENSE', 2, { source: 'WORKSHOP', inventoryLotId: 'lot-89', batch: '89' }),
		],
		lots: [{ id: 'lot-89', productId: 'p1', number: '89', initialQuantity: new Prisma.Decimal(10), remainingQuantity: new Prisma.Decimal(8), expiryDate: null }],
	})
	await assert.rejects(cancel(db.client, 'workshop-issue'), /отменяется вместе с карточкой/)
	assert.equal(db.snapshot().corrections.length, 0)
	const record = await createMovementCancellation({
		movementId: 'workshop-issue', adminId: 'admin1', reason: 'Отмена карточки', allowWorkshop: true,
	}, db.client) as { reversalMovement: TestMovement }
	assert.equal(record.reversalMovement.type, 'INCOME')
	assert.equal(record.reversalMovement.inventoryLotId, 'lot-89')
	assert.equal(db.snapshot().lots[0].remainingQuantity.toString(), '10')
	assert.equal(db.snapshot().corrections.length, 1)
})

for (const source of ['LEGACY', 'INITIAL_IMPORT'] as const) {
	test(`rejects ${source} movements without writing`, async () => {
		const db = makeDatabase({ movements: [makeMovement('old', 'INCOME', 5, { source })] })
		await assert.rejects(cancel(db.client, 'old'), /Эту операцию нельзя отменить/)
		assert.equal(db.snapshot().movements.length, 1)
		assert.equal(db.snapshot().corrections.length, 0)
	})
}

test('rejects a second cancellation of the same movement', async () => {
	const db = makeDatabase({ movements: [makeMovement('income', 'INCOME', 8)] })
	await cancel(db.client, 'income')
	await assert.rejects(cancel(db.client, 'income'), /уже отменена/)
	assert.equal(db.snapshot().corrections.length, 1)
})

test('allows cancelling a previous replacement but never its reversal', async () => {
	const db = makeDatabase({
		movements: [makeMovement('replacement', 'INCOME', 3, { source: 'CORRECTION' })],
		corrections: [{ id: 'previous', originalMovementId: 'old', reversalMovementId: 'old-reversal', replacementMovementId: 'replacement' }],
	})
	const record = await cancel(db.client, 'replacement') as { originalMovementId: string; reversalMovement: TestMovement }
	assert.equal(record.originalMovementId, 'replacement')
	assert.equal(record.reversalMovement.type, 'EXPENSE')
	assert.equal(db.snapshot().corrections.length, 2)
	await assert.rejects(cancel(db.client, record.reversalMovement.id), /Компенсационные операции/)
})

test('rejects cancelling a compensation movement', async () => {
	const db = makeDatabase({ movements: [makeMovement('income', 'INCOME', 10)] })
	await cancel(db.client, 'income')
	const reversalId = db.snapshot().corrections[0].reversalMovementId
	await assert.rejects(cancel(db.client, reversalId), /Компенсационные операции/)
})

test('rejects cancel when compensation would make balance negative', async () => {
	const db = makeDatabase({ movements: [
		makeMovement('income', 'INCOME', 10),
		makeMovement('used', 'EXPENSE', 7),
	] })
	await assert.rejects(cancel(db.client, 'income'), /Недостаточно остатка/)
	assert.equal(db.snapshot().movements.length, 2)
	assert.equal(db.snapshot().corrections.length, 0)
})

test('rolls back reversal if audit write fails', async () => {
	const db = makeDatabase({ movements: [makeMovement('income', 'INCOME', 8)], failAudit: true })
	await assert.rejects(cancel(db.client, 'income'), /injected audit failure/)
	assert.equal(db.snapshot().movements.length, 1)
	assert.equal(db.snapshot().corrections.length, 0)
})

test('serializes competing cancellations so they cannot make stock negative', async () => {
	const db = makeDatabase({ movements: [
		makeMovement('income-a', 'INCOME', 7),
		makeMovement('income-b', 'INCOME', 7),
		makeMovement('spent', 'EXPENSE', 4),
	] })
	const results = await Promise.allSettled([cancel(db.client, 'income-a'), cancel(db.client, 'income-b')])
	assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1)
	assert.equal(results.filter((item) => item.status === 'rejected').length, 1)
	assert.equal(db.snapshot().corrections.length, 1)
})

for (const [unit, expected] of [['PCS', '9 шт.'], ['ROLL', '9 рулонов'], ['PACK', '9 упаковок']] as const) {
	test(`formats insufficient ${unit} balance with the correct Russian unit`, async () => {
		const productId = unit === 'PCS' ? 'p2' : unit === 'ROLL' ? 'p3' : 'p4'
		const db = makeDatabase({ movements: [
			makeMovement('income', 'INCOME', 10, { productId }),
			makeMovement('spent', 'EXPENSE', 1, { productId }),
		] })
		await assert.rejects(cancel(db.client, 'income'), (error: unknown) => {
			assert.ok(error instanceof Error && error.message.includes(expected))
			return true
		})
	})
}

test('retries known P2034 aborts but does not retry ambiguous P2028 results', async () => {
	const prismaError = (code: string) => new Prisma.PrismaClientKnownRequestError('transaction failure', { code, clientVersion: 'test' })
	let serializationAttempts = 0
	const retryClient = {
		$transaction: async (work: () => Promise<unknown>) => {
			serializationAttempts += 1
			if (serializationAttempts === 1) throw prismaError('P2034')
			return work()
		},
	}
	assert.equal(await withMovementWriteTransaction(async () => 'committed', retryClient as never), 'committed')
	assert.equal(serializationAttempts, 2)

	let ambiguousAttempts = 0
	const ambiguousClient = {
		$transaction: async () => {
			ambiguousAttempts += 1
			throw prismaError('P2028')
		},
	}
	await assert.rejects(withMovementWriteTransaction(async () => 'never', ambiguousClient as never))
	assert.equal(ambiguousAttempts, 1)
	assert.equal(getMovementTransactionFailure(prismaError('P2028')).status, 503)
})

test('API rejects non-admin users and blank reasons', async () => {
	const noCall = async () => { throw new Error('correction should not be called') }
	const forbidden = await handleMovementCancellation(new Request('http://local/api', { method: 'POST', body: JSON.stringify({ reason: 'x' }) }), Promise.resolve({ id: 'm1' }), {
		getCurrentUser: async () => ({ id: 'u1', name: 'Storekeeper', username: 'keeper', role: 'STOREKEEPER' }),
		createMovementCancellation: noCall as never,
	})
	assert.equal(forbidden.status, 403)
	const blankReason = await handleMovementCancellation(new Request('http://local/api', { method: 'POST', body: JSON.stringify({ reason: '   ' }) }), Promise.resolve({ id: 'm1' }), {
		getCurrentUser: async () => ({ id: 'a1', name: 'Admin', username: 'admin', role: 'ADMIN' }),
		createMovementCancellation: noCall as never,
	})
	assert.equal(blankReason.status, 400)
})
