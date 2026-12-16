import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { withMovementWriteTransaction } from '@/lib/movement-operations'
import { prisma } from '@/lib/prisma'
import {
	lockWorkshopDay,
	WorkshopOperationError,
	workshopDayInclude,
	workshopDaySnapshot,
	workshopDayView,
} from '@/lib/workshop-operations'

export async function POST(_request: Request, { params }: { params: Promise<{ id: string; rowId: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role !== 'ADMIN') return noWorkshopAccess(user)
	const { id, rowId } = await params
	try {
		const day = await withMovementWriteTransaction(async (tx) => {
			const before = await lockWorkshopDay(tx, id)
			if (!before) throw new WorkshopOperationError('Карточка не найдена', 404)
			if (before.status === 'CONFIRMED') throw new WorkshopOperationError('Карточка уже подтверждена', 409)
			if (before.status === 'CANCELLED') throw new WorkshopOperationError('Отменённую карточку нельзя подтвердить', 409)
			const row = before.rows.find((item) => item.id === rowId)
			if (!row) throw new WorkshopOperationError('Операция не найдена', 404)
			if (!row.productId || !row.product || row.product.category !== 'RAW_MATERIAL' || !row.product.isActive) {
				throw new WorkshopOperationError('Для операции не найдено активное сырьё из складского справочника', 409)
			}
			if (row.lotAllocations.some((allocation) => allocation.movementId)) {
				throw new WorkshopOperationError('По этой операции складское списание уже проведено; пропустить партии нельзя', 409)
			}
			if (row.lotAllocationSkipped) return before

			await tx.workshopMovementRowLotAllocation.deleteMany({ where: { rowId, movementId: null } })
			await tx.workshopMovementRow.update({ where: { id: rowId }, data: { lotAllocationSkipped: true } })
			const after = await tx.workshopMovementDay.findUnique({ where: { id }, include: workshopDayInclude })
			if (!after) throw new WorkshopOperationError('Карточка не найдена после сохранения пропуска', 404)
			await tx.workshopMovementAudit.create({
				data: {
					dayId: id,
					authorId: user.id,
					action: 'LOT_ALLOCATION_ASSIGNED',
					reason: `Администратор пропустил распределение партий операции №${row.rowNumber}; складские остатки не менялись`,
					before: { status: before.status, rows: workshopDaySnapshot(before), affectedRowId: rowId } as Prisma.InputJsonValue,
					after: { status: after.status, rows: workshopDaySnapshot(after), affectedRowId: rowId } as Prisma.InputJsonValue,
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
