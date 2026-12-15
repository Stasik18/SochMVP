import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { prisma } from '@/lib/prisma'
import { withMovementWriteTransaction } from '@/lib/movement-operations'
import { consumeWorkshopDayAllocations } from '@/lib/workshop-lot-allocations'
import { calculateWorkshopRow } from '@/lib/workshop-calculations'
import {
	lockWorkshopDay,
	workshopRowProductName,
	WorkshopOperationError,
	workshopDayInclude,
	workshopDaySnapshot,
	workshopDayView,
} from '@/lib/workshop-operations'

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER') return noWorkshopAccess(user)
	const { id } = await params
	try {
		const day = await withMovementWriteTransaction(async (tx) => {
			const before = await lockWorkshopDay(tx, id)
			if (!before) throw new WorkshopOperationError('Карточка не найдена', 404)
			if (before.status === 'CANCELLED') throw new WorkshopOperationError('Отменённую карточку нельзя подтвердить', 409)
			if (before.status === 'CONFIRMED') throw new WorkshopOperationError('Карточка уже подтверждена', 409)
			if (!before.rows.length) throw new WorkshopOperationError('Добавьте хотя бы одну операцию', 400)

			for (const row of before.rows) {
				if (!row.product && !row.legacyProduct) throw new WorkshopOperationError('У строки отсутствует продукция', 400)
				calculateWorkshopRow({
					productId: row.productId ?? `legacy:${row.legacyProductId}`,
					productName: workshopRowProductName(row),
					inputGross: row.inputGross,
					tareWeight: row.tareWeight,
					injectorGross: row.injectorGross,
					injectorNet: row.injectorNet,
					massageGross: row.massageGross,
					inputNet: row.inputNet,
					massageNet: row.massageNet,
				})
			}
			await consumeWorkshopDayAllocations(tx, before, user.id)

			const now = new Date()
			await tx.workshopMovementDay.update({
				where: { id },
				data: { status: 'CONFIRMED', confirmedById: user.id, confirmedAt: now },
			})
			const after = await tx.workshopMovementDay.findUnique({ where: { id }, include: workshopDayInclude })
			if (!after) throw new WorkshopOperationError('Карточка не найдена', 404)
			await tx.workshopMovementAudit.create({
				data: {
					dayId: id,
					authorId: user.id,
					action: 'CONFIRMED',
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
