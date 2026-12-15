import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { prisma } from '@/lib/prisma'
import { lockProductRows, withMovementWriteTransaction } from '@/lib/movement-operations'
import { releaseWorkshopDayAllocations } from '@/lib/workshop-lot-allocations'
import {
	assertWorkshopEditor,
	lockWorkshopDay,
	matchesWorkshopRowRequest,
	parseWorkshopRowInput,
	refreshWorkshopDayAfterMutation,
	WorkshopOperationError,
	workshopDayView,
} from '@/lib/workshop-operations'

const rowSchema = z.object({
	clientRequestId: z.string().uuid(),
	productId: z.string().min(1),
	inputGross: z.string().optional(),
	tareWeight: z.string().optional(),
	injectorGross: z.string().optional(),
	massageGross: z.string().optional(),
	reason: z.string().max(1000).optional(),
}).strict()

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER') return noWorkshopAccess(user)
	const parsed = rowSchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Проверьте значения операции' }, { status: 400 })
	const { id } = await params
	try {
		const result = await withMovementWriteTransaction(async (tx) => {
			const before = await lockWorkshopDay(tx, id)
			if (!before) throw new WorkshopOperationError('Карточка не найдена', 404)
			const existing = before.rows.find((row) => row.clientRequestId === parsed.data.clientRequestId)
			if (existing) {
				if (existing.productId === null || existing.productId !== parsed.data.productId) {
					throw new WorkshopOperationError('Этот ключ уже использован для другой операции', 409)
				}
				const product = await tx.product.findUnique({
					where: { id: existing.productId },
					select: { id: true, name: true, category: true },
				})
				if (!product || product.category !== 'RAW_MATERIAL') throw new WorkshopOperationError('Сырьё не найдено', 404)
				const values = parseWorkshopRowInput(parsed.data, product)
				if (!matchesWorkshopRowRequest(existing, values)) {
					throw new WorkshopOperationError('Этот ключ уже использован для другой операции', 409)
				}
				return { day: before, replayed: true }
			}
			const previousCreation = await tx.workshopMovementAudit.findUnique({
				where: { dayId_clientRequestId: { dayId: id, clientRequestId: parsed.data.clientRequestId } },
				select: { id: true },
			})
			if (previousCreation) {
				throw new WorkshopOperationError('Операция с этим ключом уже была обработана и затем удалена', 409)
			}
			assertWorkshopEditor(before.status, user.role)
			if (before.status !== 'DRAFT' && !parsed.data.reason?.trim()) {
				throw new WorkshopOperationError('Укажите причину изменения подтверждённой карточки', 400)
			}
			const idsToLock = [...new Set([...before.rows.flatMap((row) => row.productId ? [row.productId] : []), parsed.data.productId])]
			const lockedProducts = await lockProductRows(tx, idsToLock)
			if (lockedProducts.length !== idsToLock.length) throw new WorkshopOperationError('Не удалось заблокировать все товары сырья', 409)
			if (before.status === 'CONFIRMED') await releaseWorkshopDayAllocations(tx, before, user.id, parsed.data.reason!.trim())
			const product = await tx.product.findUnique({
				where: { id: parsed.data.productId },
				select: { id: true, name: true, isActive: true, category: true },
			})
			if (!product || product.category !== 'RAW_MATERIAL' || !product.isActive) throw new WorkshopOperationError('Активное сырьё не найдено', 404)
			const values = parseWorkshopRowInput(parsed.data, product)
			const rowNumber = Math.max(0, ...before.rows.map((row) => row.rowNumber)) + 1
			await tx.workshopMovementRow.create({ data: { ...values, dayId: id, rowNumber, clientRequestId: parsed.data.clientRequestId } })
			const day = await refreshWorkshopDayAfterMutation(
				tx, before, user.id, 'ROW_ADDED', parsed.data.reason?.trim(), parsed.data.clientRequestId,
			)
			return { day, replayed: false }
		}, prisma)
		return NextResponse.json(
			{ day: workshopDayView(result.day), replayed: result.replayed },
			{ status: result.replayed ? 200 : 201 },
		)
	} catch (error) {
		return workshopErrorResponse(error)
	}
}
