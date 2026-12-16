import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { workshopDayView, getWorkshopDay } from '@/lib/workshop-operations'
import { z } from 'zod'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { prisma } from '@/lib/prisma'
import { lockWorkshopDay, WorkshopOperationError } from '@/lib/workshop-operations'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 })
	const { id } = await params
	const day = await getWorkshopDay(id)
	if (!day) return NextResponse.json({ error: 'Карточка не найдена' }, { status: 404 })
	return NextResponse.json({ day: workshopDayView(day, user.role !== 'VIEWER') })
}

const deleteSchema = z.object({ confirmationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict()

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role !== 'ADMIN') return noWorkshopAccess(user)
	const parsed = deleteSchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Повторно укажите дату карточки' }, { status: 400 })
	const { id } = await params
	try {
		const deleted = await prisma.$transaction(async (tx) => {
			const day = await lockWorkshopDay(tx, id)
			if (!day) throw new WorkshopOperationError('Карточка не найдена', 404)
			const date = day.date.toISOString().slice(0, 10)
			if (date !== parsed.data.confirmationDate) {
				throw new WorkshopOperationError('Дата не совпадает. Карточка не удалена', 409)
			}
			const hasLotHistory = day.rows.some((row) => row.lotAllocations.length > 0)
				|| day.audits.some((audit) => audit.action === 'LOT_ALLOCATION_ASSIGNED' || audit.action === 'LOT_ALLOCATION_SKIPPED')
			if (hasLotHistory) {
				throw new WorkshopOperationError('Карточку с историей назначения или списания партий нельзя удалить', 409)
			}
			await tx.workshopMovementAudit.deleteMany({ where: { dayId: id } })
			await tx.workshopMovementRow.deleteMany({ where: { dayId: id } })
			await tx.workshopMovementDay.delete({ where: { id } })
			return { date }
		})
		return NextResponse.json({ deleted })
	} catch (error) {
		return workshopErrorResponse(error)
	}
}
