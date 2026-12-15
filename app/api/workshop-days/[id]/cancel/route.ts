import { NextResponse } from 'next/server'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { prisma } from '@/lib/prisma'
import { withMovementWriteTransaction } from '@/lib/movement-operations'
import { cancelWorkshopDayAllocations } from '@/lib/workshop-lot-allocations'
import {
	lockWorkshopDay,
	WorkshopOperationError,
	workshopDayInclude,
	workshopDaySnapshot,
	workshopDayView,
} from '@/lib/workshop-operations'

const schema = z.object({ reason: z.string().trim().min(1).max(1000) }).strict()

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role !== 'ADMIN') return noWorkshopAccess(user)
	const parsed = schema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Укажите причину отмены карточки' }, { status: 400 })
	const { id } = await params
	try {
		const day = await withMovementWriteTransaction(async (tx) => {
			const before = await lockWorkshopDay(tx, id)
			if (!before) throw new WorkshopOperationError('Карточка не найдена', 404)
			if (before.status === 'CANCELLED') throw new WorkshopOperationError('Карточка уже отменена', 409)
			await cancelWorkshopDayAllocations(tx, before, user.id, parsed.data.reason)
			const afterBase = await tx.workshopMovementDay.update({ where: { id }, data: { status: 'CANCELLED' } })
			const after = await tx.workshopMovementDay.findUnique({ where: { id: afterBase.id }, include: workshopDayInclude })
			if (!after) throw new WorkshopOperationError('Карточка не найдена', 404)
			await tx.workshopMovementAudit.create({
				data: {
					dayId: id,
					authorId: user.id,
					action: 'CANCELLED',
					reason: parsed.data.reason,
					before: { status: before.status, rows: workshopDaySnapshot(before) } as Prisma.InputJsonValue,
					after: { status: after.status, rows: workshopDaySnapshot(after) } as Prisma.InputJsonValue,
				},
			})
			return after
		}, prisma)
		return NextResponse.json({ day: workshopDayView(day) })
	} catch (error) {
		return workshopErrorResponse(error)
	}
}
