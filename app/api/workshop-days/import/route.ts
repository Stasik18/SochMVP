import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { prisma } from '@/lib/prisma'
import { lockProductRows } from '@/lib/movement-operations'
import {
	lockWorkshopDay,
	parseWorkshopRowInput,
	refreshWorkshopDayAfterMutation,
	createWorkshopDayForDate,
	WorkshopOperationError,
	workshopDayView,
} from '@/lib/workshop-operations'

const weight = z.string().max(20).nullable().optional()
const importSchema = z.object({
	date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	rows: z.array(z.object({
		clientRequestId: z.string().uuid(),
		rowNumber: z.number().int().positive().max(10_000),
		productId: z.string().min(1),
		producedProductId: z.string().min(1),
		inputGross: weight,
		tareWeight: weight,
		inputNet: weight,
		injectorGross: weight,
		massageGross: weight,
		massageNet: weight,
	})).min(1).max(500),
}).strict()

export async function POST(request: Request) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER') return noWorkshopAccess(user)
	const length = Number(request.headers.get('content-length') ?? 0)
	if (length > 1024 * 1024) return NextResponse.json({ error: 'Слишком большой запрос импорта' }, { status: 413 })
	const parsed = importSchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Проверьте дату и строки импорта' }, { status: 400 })
	const { date, rows } = parsed.data
	const validDate = new Date(`${date}T00:00:00.000Z`)
	if (!Number.isFinite(validDate.getTime()) || validDate.toISOString().slice(0, 10) !== date) {
		return NextResponse.json({ error: 'Укажите существующую календарную дату' }, { status: 400 })
	}
	const rowNumbers = rows.map((row) => row.rowNumber)
	if (new Set(rowNumbers).size !== rowNumbers.length) return NextResponse.json({ error: 'Номера операций должны быть уникальными' }, { status: 400 })
	const clientRequestIds = rows.map((row) => row.clientRequestId)
	if (new Set(clientRequestIds).size !== clientRequestIds.length) return NextResponse.json({ error: 'Повторяются ключи операций импорта' }, { status: 400 })
	const productIds = [...new Set(rows.map((row) => row.productId))].sort((a, b) => a.localeCompare(b))
	const producedProductIds = [...new Set(rows.map((row) => row.producedProductId))].sort((a, b) => a.localeCompare(b))
	const allProductIds = [...new Set([...productIds, ...producedProductIds])].sort((a, b) => a.localeCompare(b))
	try {
		const result = await prisma.$transaction(async (tx) => {
			const lockedProducts = await lockProductRows(tx, allProductIds)
			if (lockedProducts.length !== allProductIds.length) throw new WorkshopOperationError('Выбранный товар не найден', 409)
			const products = await tx.product.findMany({ where: { id: { in: productIds }, category: 'RAW_MATERIAL', isActive: true } })
			const productById = new Map(products.map((product) => [product.id, product]))
			if (products.length !== productIds.length) throw new WorkshopOperationError('Продукция не найдена или деактивирована', 409)
			const producedProducts = await tx.product.findMany({ where: { id: { in: producedProductIds }, category: 'PRODUCTS', isActive: true } })
			if (producedProducts.length !== producedProductIds.length) throw new WorkshopOperationError('Готовая продукция не найдена или деактивирована', 409)
			const prepared = rows.map((row) => {
				const product = productById.get(row.productId)!
				const values = parseWorkshopRowInput(row, product)
				return { row, values }
			})
			const created = await createWorkshopDayForDate(tx, { date: validDate, createdById: user.id })
			let current = await lockWorkshopDay(tx, created.id)
			if (!current) throw new WorkshopOperationError('Не удалось создать дневную карточку', 500)
			for (const { row, values } of prepared) {
				await tx.workshopMovementRow.create({
					data: { ...values, dayId: created.id, rowNumber: row.rowNumber, clientRequestId: row.clientRequestId },
				})
				current = await refreshWorkshopDayAfterMutation(tx, current, user.id, 'ROW_ADDED', undefined, row.clientRequestId)
			}
			return { day: workshopDayView(current), created: true }
		}, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
		return NextResponse.json(result, { status: 201 })
	} catch (error) {
		if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
			return NextResponse.json({ error: 'Карточка за эту дату уже существует; проверьте список карточек перед повторным импортом' }, { status: 409 })
		}
		return workshopErrorResponse(error)
	}
}
