import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { lockProductRows, withMovementWriteTransaction } from '@/lib/movement-operations'
import { prisma } from '@/lib/prisma'
import {
	lockWorkshopDay,
	workshopDaySnapshot,
	WorkshopOperationError,
	workshopDayView,
} from '@/lib/workshop-operations'

const requestSchema = z.object({ producedProductId: z.string().min(1) }).strict()

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; rowId: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role !== 'ADMIN') return noWorkshopAccess(user)
	const parsed = requestSchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Выберите произведённую продукцию' }, { status: 400 })
	const { id, rowId } = await params
	try {
		const day = await withMovementWriteTransaction(async (tx) => {
			const before = await lockWorkshopDay(tx, id)
			if (!before) throw new WorkshopOperationError('Карточка не найдена', 404)
			if (before.status !== 'CONFIRMED') throw new WorkshopOperationError('Изменять произведённую продукцию этим действием можно только в подтверждённой карточке', 409)
			const row = before.rows.find((item) => item.id === rowId)
			if (!row) throw new WorkshopOperationError('Производственная строка не найдена', 404)

			const lockedProducts = await lockProductRows(tx, [parsed.data.producedProductId])
			if (lockedProducts.length !== 1) throw new WorkshopOperationError('Выбранная продукция не найдена', 404)
			const product = await tx.product.findUnique({
				where: { id: parsed.data.producedProductId },
				select: { id: true, category: true },
			})
			if (!product || product.category !== 'PRODUCTS') {
				throw new WorkshopOperationError('Выберите товар категории «Готовая продукция»', 400)
			}
			if (row.producedProductId === product.id) return before

			await tx.workshopMovementRow.update({ where: { id: rowId }, data: { producedProductId: product.id } })
			const after = await lockWorkshopDay(tx, id)
			if (!after) throw new WorkshopOperationError('Карточка не найдена после изменения', 404)
			await tx.workshopMovementAudit.create({
				data: {
					dayId: id,
					authorId: user.id,
					action: 'ROW_UPDATED',
					before: { status: before.status, rows: workshopDaySnapshot(before) } as Prisma.InputJsonValue,
					after: { status: after.status, rows: workshopDaySnapshot(after) } as Prisma.InputJsonValue,
				},
			})
			const audited = await lockWorkshopDay(tx, id)
			if (!audited) throw new WorkshopOperationError('Карточка не найдена после записи аудита', 404)
			return audited
		}, prisma)
		return NextResponse.json({ day: workshopDayView(day) })
	} catch (error) {
		return workshopErrorResponse(error)
	}
}
