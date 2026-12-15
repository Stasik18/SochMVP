import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { lockProductRows } from '../lib/movement-operations'

const prisma = new PrismaClient()
const openingDate = new Date('2026-12-02T00:00:00.000Z')
const dayAfterOpening = new Date('2026-12-03T00:00:00.000Z')
const openingComment = 'Начальная инвентаризация'
const inputFile = resolve(process.cwd(), process.env.INITIAL_STOCK_FILE || 'stock-manager-initial-import.json')

const rowSchema = z.object({
	sourceSku: z.string().trim().min(1),
	name: z.string().trim().min(1).max(120),
	category: z.enum(['PACKAGING', 'SPICES', 'PRODUCTS', 'RAW_MATERIAL']),
	unit: z.enum(['KG', 'PCS', 'ROLL', 'PACK']),
	openingQuantity: z.number().finite().nonnegative(),
})

type StockRow = z.infer<typeof rowSchema> & { quantity: Prisma.Decimal }
type PlannedRow = {
	row: StockRow
	productId?: string
	createProduct: boolean
	createMovement: boolean
	reason?: string
}

function parseRows(raw: unknown): StockRow[] {
	const parsed = z.array(rowSchema).safeParse(raw)
	if (!parsed.success) {
		throw new Error(`JSON не соответствует формату импорта: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
	}

	const names = new Set<string>()
	const skus = new Set<string>()
	return parsed.data.map((row) => {
		if (row.category !== 'PACKAGING' && row.unit !== 'KG') {
			throw new Error(`${row.sourceSku}: для категории ${row.category} допустима только единица KG`)
		}
		const uniqueName = `${row.category}\u0000${row.name}`
		if (names.has(uniqueName)) throw new Error(`Повтор товара в JSON: ${row.category} / ${row.name}`)
		if (skus.has(row.sourceSku)) throw new Error(`Повтор sourceSku в JSON: ${row.sourceSku}`)
		names.add(uniqueName)
		skus.add(row.sourceSku)

		const quantity = new Prisma.Decimal(String(row.openingQuantity))
		if (quantity.decimalPlaces() > 3 || quantity.greaterThan('999999999.999')) {
			throw new Error(`${row.sourceSku}: количество не помещается в Decimal(12,3): ${row.openingQuantity}`)
		}
		return { ...row, quantity }
	})
}

function assertRailwayProduction() {
	if (process.env.RAILWAY_ENVIRONMENT_NAME?.toLowerCase() !== 'production') {
		throw new Error('Безопасность: скрипт работает только с RAILWAY_ENVIRONMENT_NAME=production. Используйте Railway CLI для service и environment production.')
	}
	const connectionString = process.env.DATABASE_URL
	if (!connectionString) throw new Error('Не задан DATABASE_URL из Railway production.')
	const hostname = new URL(connectionString).hostname.toLowerCase()
	if (['localhost', '127.0.0.1', '::1'].includes(hostname)) {
		throw new Error('Безопасность: локальная база запрещена для этого импорта.')
	}
	return hostname
}

function summarize(rows: StockRow[]) {
	const sums = new Map<string, Prisma.Decimal>()
	for (const row of rows) {
		const key = `${row.category} / ${row.unit}`
		sums.set(key, (sums.get(key) ?? new Prisma.Decimal(0)).plus(row.quantity))
	}
	return [...sums.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, quantity]) => `${key}: ${quantity.toFixed(3)}`)
}

function printReport(rows: StockRow[], plan: PlannedRow[], hostname: string, apply: boolean) {
	const toCreateProducts = plan.filter((item) => item.createProduct)
	const toCreateMovements = plan.filter((item) => item.createMovement)
	const skipped = plan.filter((item) => !item.createProduct && !item.createMovement)
	console.log(`\nПредварительный отчёт${apply ? ' перед импортом' : ' (режим просмотра)'}`)
	console.log(`Railway environment: production; DB host: ${hostname}`)
	console.log(`Файл: ${inputFile}`)
	console.log(`Товаров в JSON: ${rows.length}`)
	console.log(`Будет создано товаров: ${toCreateProducts.length}`)
	console.log(`Будет создано начальных движений: ${toCreateMovements.length}`)
	console.log('Суммы по категориям и единицам (единицы не смешиваются):')
	for (const line of summarize(rows)) console.log(`  ${line}`)
	console.log(`Товаров с нулевым количеством: ${rows.filter((row) => row.quantity.isZero()).length}`)
	console.log(`Пропущено/требует внимания: ${skipped.length}`)
	for (const item of skipped) {
		console.log(`  ${item.row.sourceSku} | ${item.row.name} | ${item.reason ?? 'уже существует'}`)
	}
	if (apply) console.log('Изменения будут выполнены в одной Prisma-транзакции.')
}

async function main() {
	const apply = process.argv.includes('--apply')
	const unknownArguments = process.argv.slice(2).filter((argument) => argument !== '--apply')
	if (unknownArguments.length) throw new Error(`Неизвестные параметры: ${unknownArguments.join(' ')}`)

	const rows = parseRows(JSON.parse(await readFile(inputFile, 'utf8')))
	const hostname = assertRailwayProduction()

	await prisma.$transaction(async (tx) => {
		const products = rows.length
			? await tx.product.findMany({
				where: { OR: rows.map(({ name, category }) => ({ name, category })) },
				select: { id: true, name: true, category: true, unit: true, isActive: true },
			})
			: []
		await lockProductRows(tx, products.map((product) => product.id))
		const existingByKey = new Map(products.map((product) => [`${product.category}\u0000${product.name}`, product]))
		const existingIds = products.map((product) => product.id)
		const existingMovements = existingIds.length
			? await tx.movement.findMany({
				where: { productId: { in: existingIds } },
				select: { id: true, productId: true, type: true, quantity: true, comment: true, createdAt: true },
			})
			: []
		const movementsByProduct = new Map<string, typeof existingMovements>()
		for (const movement of existingMovements) {
			movementsByProduct.set(movement.productId, [...(movementsByProduct.get(movement.productId) ?? []), movement])
		}

		const plan: PlannedRow[] = rows.map((row) => {
			const existing = existingByKey.get(`${row.category}\u0000${row.name}`)
			if (!existing) return { row, createProduct: true, createMovement: row.quantity.greaterThan(0) }
			if (!existing.isActive) return { row, productId: existing.id, createProduct: false, createMovement: false, reason: 'товар уже архивирован; данные не изменяются' }
			if (existing.unit !== row.unit) return { row, productId: existing.id, createProduct: false, createMovement: false, reason: `единица существующего товара ${existing.unit} отличается от ${row.unit}` }

			const productMovements = movementsByProduct.get(existing.id) ?? []
			const initialMovement = productMovements.find((movement) =>
				movement.type === 'INCOME' &&
				movement.comment === openingComment &&
				movement.createdAt >= openingDate &&
				movement.createdAt < dayAfterOpening,
			)
			if (initialMovement) {
				const sameQuantity = new Prisma.Decimal(initialMovement.quantity).equals(row.quantity)
				return { row, productId: existing.id, createProduct: false, createMovement: false, reason: sameQuantity ? 'начальное движение уже есть' : 'найдено начальное движение с другим количеством; требуется проверка' }
			}
			if (productMovements.length > 0) {
				return { row, productId: existing.id, createProduct: false, createMovement: false, reason: 'у товара уже есть движения; начальное количество не добавлено во избежание изменения остатка' }
			}
			return { row, productId: existing.id, createProduct: false, createMovement: row.quantity.greaterThan(0), reason: 'товар уже существует; будет использован без изменения его данных' }
		})

		printReport(rows, plan, hostname, apply)
		if (!apply) return

		const movementsToCreate = plan.filter((item) => item.createMovement)
		const admin = movementsToCreate.length
			? await tx.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' }, select: { id: true } })
			: null
		if (movementsToCreate.length && !admin) throw new Error('В production не найден пользователь ADMIN для аудита движений; импорт отменён.')

		for (const item of plan) {
			let productId = item.productId
			if (item.createProduct) {
				const product = await tx.product.create({
					data: { name: item.row.name, category: item.row.category, unit: item.row.unit },
					select: { id: true },
				})
				productId = product.id
				if (item.createMovement) await lockProductRows(tx, [productId])
			}
			if (item.createMovement && productId && admin) {
				const movement = await tx.movement.create({
					data: {
						type: 'INCOME',
						source: 'INITIAL_IMPORT',
						productId,
						quantity: item.row.quantity,
						comment: openingComment,
						createdAt: openingDate,
						userId: admin.id,
					},
				})
				const unallocated = await tx.unallocatedStock.upsert({
					where: { productId },
					create: { productId, quantity: item.row.quantity, updatedAt: openingDate },
					update: { quantity: { increment: item.row.quantity } },
				})
				await tx.movement.update({ where: { id: movement.id }, data: { unallocatedStockId: unallocated.id } })
			}
		}
		console.log(`Импорт завершён: создано товаров ${plan.filter((item) => item.createProduct).length}, движений ${movementsToCreate.length}.`)
	}, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 10_000, timeout: 120_000 })
}

main()
	.catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error)
		process.exitCode = 1
	})
	.finally(async () => prisma.$disconnect())
