import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Prisma, WorkshopMovementAuditAction } from '@prisma/client'
import type { WorkshopMovementAuditAction as WorkshopMovementAuditActionType } from '@prisma/client'
import { createWorkshopDayForDate, WorkshopOperationError } from '../lib/workshop-operations'

type TestDay = {
	id: string
	date: Date
	status: 'DRAFT' | 'REVIEW_REQUIRED' | 'CONFIRMED' | 'CANCELLED'
	createdById: string
	rows: unknown[]
	audits: unknown[]
}

function makeStore(initial: TestDay[] = []) {
	const days = initial.map((day) => structuredClone(day))
	let nextId = 1
	let createQueue = Promise.resolve()
	const tx = {
		workshopMovementDay: {
			findFirst: async ({ where }: { where: { date: Date; status: { not: string } } }) =>
				days.find((day) => day.date.getTime() === where.date.getTime() && day.status !== where.status.not) ?? null,
			create: async ({ data }: { data: { date: Date; createdById: string } }) => {
				let release!: () => void
				const previous = createQueue
				createQueue = new Promise<void>((resolve) => { release = resolve })
				await previous
				try {
					if (days.some((day) => day.date.getTime() === data.date.getTime() && day.status !== 'CANCELLED')) {
						throw new Prisma.PrismaClientKnownRequestError('partial unique date conflict', { code: 'P2002', clientVersion: 'test' })
					}
					const created: TestDay = {
						id: `day-${nextId++}`, date: data.date, createdById: data.createdById,
						status: 'DRAFT', rows: [], audits: [],
					}
					days.push(created)
					return created
				} finally {
					release()
				}
			},
		},
	}
	return { tx: tx as never, days }
}

const date = new Date('2026-12-16T00:00:00.000Z')

test('creates the first workshop card for a date', async () => {
	const store = makeStore()
	const created = await createWorkshopDayForDate(store.tx, { date, createdById: 'user-1' })
	assert.equal(created.id, 'day-1')
	assert.equal(created.status, 'DRAFT')
	assert.equal(store.days.length, 1)
})

test('rejects a second active card for the same date with a friendly 409 error', async () => {
	const store = makeStore()
	await createWorkshopDayForDate(store.tx, { date, createdById: 'user-1' })
	await assert.rejects(createWorkshopDayForDate(store.tx, { date, createdById: 'user-2' }), (error: unknown) => {
		assert.ok(error instanceof WorkshopOperationError)
		assert.equal(error.status, 409)
		assert.match(error.message, /Действующая карточка за эту дату уже существует/)
		return true
	})
	assert.equal(store.days.length, 1)
})

test('creates an independent card after the previous card was cancelled and preserves its history', async () => {
	const oldCard: TestDay = {
		id: 'cancelled-day', date, status: 'CANCELLED', createdById: 'old-user',
		rows: [{ id: 'old-row', allocations: [{ lotNumber: '89', quantity: '5' }] }],
		audits: [{ id: 'old-audit', action: 'CANCELLED', reason: 'Исходная причина' }],
	}
	const store = makeStore([oldCard])
	const previousSnapshot = structuredClone(store.days[0])
	const created = await createWorkshopDayForDate(store.tx, { date, createdById: 'new-user' })
	assert.notEqual(created.id, oldCard.id)
	assert.equal(store.days.length, 2)
	assert.deepEqual(store.days[0], previousSnapshot)
	assert.deepEqual(store.days[1].rows, [])
	assert.deepEqual(store.days[1].audits, [])
})

test('concurrent creates for one date allow exactly one active card', async () => {
	const store = makeStore()
	const outcomes = await Promise.allSettled([
		createWorkshopDayForDate(store.tx, { date, createdById: 'user-1' }),
		createWorkshopDayForDate(store.tx, { date, createdById: 'user-2' }),
	])
	assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1)
	const rejected = outcomes.find((result) => result.status === 'rejected')
	assert.ok(rejected && rejected.status === 'rejected' && rejected.reason instanceof WorkshopOperationError)
	assert.equal((rejected as PromiseRejectedResult).reason.status, 409)
	assert.equal(store.days.filter((day) => day.status !== 'CANCELLED').length, 1)
})

test('LOT_ALLOCATION_ASSIGNED is present in the generated Prisma enum', () => {
	const action: WorkshopMovementAuditActionType = 'LOT_ALLOCATION_ASSIGNED'
	assert.equal(action, WorkshopMovementAuditAction.LOT_ALLOCATION_ASSIGNED)
})
