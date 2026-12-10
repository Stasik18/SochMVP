import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Prisma } from '@prisma/client'
import { createMovementCancellation } from '../lib/movement-cancellation'
import { handleMovementCancellation } from '../lib/movement-cancellation-route'
import { getMovementTransactionFailure, withMovementWriteTransaction } from '../lib/movement-operations'

type TestMovement = {
	id: string
	type: 'INCOME' | 'EXPENSE' | 'ADJUSTMENT'
	source: 'MANUAL' | 'LEGACY' | 'INITIAL_IMPORT' | 'CORRECTION'
	productId: string
	quantity: Prisma.Decimal
	batch: string | null
	expiryDate: Date | null
	comment: string | null
	userId: string
	createdAt: Date
}

type TestState = {
	movements: TestMovement[]
	products: Map<string, { id: string; unit: 'KG' | 'PCS' | 'ROLL' | 'PACK'; isActive: boolean }>
	corrections: Array<Record<string, unknown> & { originalMovementId: string; reversalMovementId: string; replacementMovementId: string | null }>
}

function makeMovement(id: string, type: TestMovement['type'], quantity: number, overrides: Partial<TestMovement> = {}): TestMovement {
	return {
		id, type, source: 'MANUAL', productId: 'p1', quantity: new Prisma.Decimal(quantity),
		batch: null, expiryDate: null, comment: null, userId: 'u1', createdAt: new Date('2026-12-08T10:00:00Z'),
		...overrides,
	}
}

function makeDatabase(options: { movements?: TestMovement[]; corrections?: TestState['corrections']; failAudit?: boolean } = {}) {
	let state: TestState = {
		movements: options.movements ? [...options.movements] : [],
		products: new Map([
			['p1', { id: 'p1', unit: 'KG', isActive: true }],
			['p2', { id: 'p2', unit: 'PCS', isActive: true }],
			['p3', { id: 'p3', unit: 'ROLL', isActive: true }],
			['p4', { id: 'p4', unit: 'PACK', isActive: true }],
		]),
		corrections: options.corrections ? [...options.corrections] : [],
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
					findUnique: async ({ where, include }: { where: { id: string }; include?: unknown }) => {
						const movement = draft.movements.find((item) => item.id === where.id)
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
