import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { withMovementWriteTransaction } from '@/lib/movement-operations'
import { consumeWorkshopDayAllocations } from '@/lib/workshop-lot-allocations'
import { calculateWorkshopRow } from '@/lib/workshop-calculations'
import { prisma } from '@/lib/prisma'
import {
	lockWorkshopDay,
	WorkshopOperationError,
	workshopRowProductName,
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
				throw new WorkshopOperationError('По этой операции складское списание уже проведено', 409)
			}
			if (row.lotAllocationSkipped) throw new WorkshopOperationError('Для этой операции распределение уже пропущено', 409)
			if (!before.rows.length) throw new WorkshopOperationError('Добавьте хотя бы одну операцию', 400)
			for (const item of before.rows) {
				calculateWorkshopRow({
					productId: item.productId ?? `legacy:${item.legacyProductId}`,
					productName: workshopRowProductName(item),
					inputGross: item.inputGross,
					tareWeight: item.tareWeight,
					injectorGross: item.injectorGross,
					injectorNet: item.injectorNet,
					massageGross: item.massageGross,
					inputNet: item.inputNet,
					massageNet: item.massageNet,
				})
			}

			await tx.workshopMovementRowLotAllocation.deleteMany({ where: { rowId, movementId: null } })
			await tx.workshopMovementRow.update({ where: { id: rowId }, data: { lotAllocationSkipped: true } })
			const prepared = await lockWorkshopDay(tx, id)
			if (!prepared) throw new WorkshopOperationError('Карточка не найдена', 404)
			await consumeWorkshopDayAllocations(tx, prepared, user.id)

			const confirmedAt = new Date()
			await tx.workshopMovementDay.update({
				where: { id },
				data: { status: 'CONFIRMED', confirmedById: user.id, confirmedAt },
			})
			const after = await tx.workshopMovementDay.findUnique({ where: { id }, include: workshopDayInclude })
			if (!after) throw new WorkshopOperationError('Карточка не найдена после подтверждения', 404)
			await tx.workshopMovementAudit.create({
				data: {
					dayId: id,
					authorId: user.id,
					action: 'CONFIRMED',
					reason: `Операция №${row.rowNumber} подтверждена без распределения партий; складские остатки по ней не менялись`,
					before: { status: before.status, rows: workshopDaySnapshot(before), bypassedRowId: rowId } as Prisma.InputJsonValue,
					after: { status: after.status, rows: workshopDaySnapshot(after), bypassedRowId: rowId } as Prisma.InputJsonValue,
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
