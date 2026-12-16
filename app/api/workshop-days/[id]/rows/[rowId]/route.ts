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
	parseWorkshopRowInput,
	refreshWorkshopDayAfterMutation,
	WorkshopOperationError,
	workshopDayView,
} from '@/lib/workshop-operations'

const rowSchema = z.object({
	productId: z.string().min(1),
	producedProductId: z.string().min(1),
	inputGross: z.string().optional(),
	tareWeight: z.string().optional(),
	injectorGross: z.string().optional(),
	massageGross: z.string().optional(),
	reason: z.string().max(1000).optional(),
}).strict()

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; rowId: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER') return noWorkshopAccess(user)
	const parsed = rowSchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Проверьте значения операции' }, { status: 400 })
	const { id, rowId } = await params
	try {
		const day = await withMovementWriteTransaction(async (tx) => {
			const before = await lockWorkshopDay(tx, id)
			if (!before) throw new WorkshopOperationError('Карточка не найдена', 404)
			assertWorkshopEditor(before.status, user.role)
			if (before.status !== 'DRAFT' && !parsed.data.reason?.trim()) {
				throw new WorkshopOperationError('Укажите причину изменения подтверждённой карточки', 400)
			}
			const existing = before.rows.find((row) => row.id === rowId)
			if (!existing) throw new WorkshopOperationError('Строка не найдена', 404)
			if (existing.lotAllocations.some((allocation) => allocation.movementId)) {
				throw new WorkshopOperationError('Операцию с уже проведённым складским списанием нельзя изменить', 409)
			}
			const idsToLock = [...new Set([...before.rows.flatMap((row) => row.productId ? [row.productId] : []), parsed.data.productId, parsed.data.producedProductId])]
			const lockedProducts = await lockProductRows(tx, idsToLock)
			if (lockedProducts.length !== idsToLock.length) throw new WorkshopOperationError('Не удалось заблокировать все товары сырья', 409)
			if (before.status === 'CONFIRMED') await releaseWorkshopDayAllocations(tx, before, user.id, parsed.data.reason!.trim())
			const product = await tx.product.findUnique({
				where: { id: parsed.data.productId },
				select: { id: true, name: true, isActive: true, category: true },
			})
			if (!product || product.category !== 'RAW_MATERIAL' || (!product.isActive && product.id !== existing.productId)) {
				throw new WorkshopOperationError('Активное сырьё не найдено', 404)
			}
			const producedProduct = await tx.product.findUnique({ where: { id: parsed.data.producedProductId }, select: { category: true, isActive: true } })
			if (producedProduct?.category !== 'PRODUCTS' || (!producedProduct.isActive && parsed.data.producedProductId !== existing.producedProductId)) {
				throw new WorkshopOperationError('Выберите готовую продукцию из справочника', 404)
			}
			const values = parseWorkshopRowInput(parsed.data, product, product.id === existing.productId ? {
				inputNet: existing.inputNet,
				injectorGross: existing.injectorGross,
				injectorNet: existing.injectorNet,
				massageNet: existing.massageNet,
			} : undefined)
			await tx.workshopMovementRowLotAllocation.deleteMany({ where: { rowId } })
			await tx.workshopMovementRow.update({ where: { id: rowId }, data: { ...values, legacyProductId: null, lotAllocationSkipped: false } })
			return refreshWorkshopDayAfterMutation(tx, before, user.id, 'ROW_UPDATED', parsed.data.reason?.trim())
		}, prisma)
		return NextResponse.json({ day: workshopDayView(day) })
	} catch (error) {
		return workshopErrorResponse(error)
	}
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; rowId: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER') return noWorkshopAccess(user)
	const parsed = z.object({ reason: z.string().max(1000).optional() }).strict().safeParse(await request.json().catch(() => ({})))
	if (!parsed.success) return NextResponse.json({ error: 'Проверьте причину изменения' }, { status: 400 })
	const { id, rowId } = await params
	try {
		const day = await withMovementWriteTransaction(async (tx) => {
			const before = await lockWorkshopDay(tx, id)
			if (!before) throw new WorkshopOperationError('Карточка не найдена', 404)
			assertWorkshopEditor(before.status, user.role)
			if (before.status !== 'DRAFT' && !parsed.data.reason?.trim()) {
				throw new WorkshopOperationError('Укажите причину изменения подтверждённой карточки', 400)
			}
			const existing = before.rows.find((row) => row.id === rowId)
			if (!existing) throw new WorkshopOperationError('Строка не найдена', 404)
			if (existing.lotAllocations.some((allocation) => allocation.movementId)) {
				throw new WorkshopOperationError('Операцию с уже проведённым складским списанием нельзя удалить', 409)
			}
			if (before.status === 'CONFIRMED') await releaseWorkshopDayAllocations(tx, before, user.id, parsed.data.reason!.trim())
			await tx.workshopMovementRow.delete({ where: { id: rowId } })
			return refreshWorkshopDayAfterMutation(tx, before, user.id, 'ROW_DELETED', parsed.data.reason?.trim())
		}, prisma)
		return NextResponse.json({ day: workshopDayView(day) })
	} catch (error) {
		return workshopErrorResponse(error)
	}
}
