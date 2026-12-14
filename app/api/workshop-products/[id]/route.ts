import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { prisma } from '@/lib/prisma'
import { WorkshopOperationError } from '@/lib/workshop-operations'
import { isTongueProductName } from '@/lib/workshop-product-name'

const updateSchema = z.object({
	name: z.string().trim().min(1).max(120).optional(),
	isActive: z.boolean().optional(),
	sortOrder: z.number().int().min(0).max(10000).optional(),
}).strict().refine((value) => Object.keys(value).length > 0)

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role !== 'ADMIN') return noWorkshopAccess(user)
	const parsed = updateSchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Проверьте изменения продукции' }, { status: 400 })
	try {
		const { id } = await params
		const product = await prisma.$transaction(async (tx) => {
			const locked = await tx.$queryRaw<Array<{ id: string }>>`
				SELECT "id" FROM "WorkshopProduct" WHERE "id" = ${id} FOR UPDATE
			`
			if (!locked.length) throw new WorkshopOperationError('Продукция не найдена', 404)
			if (parsed.data.name) {
				const existing = await tx.workshopProduct.findUnique({ where: { id }, select: { name: true } })
				if (!existing) throw new WorkshopOperationError('Продукция не найдена', 404)
				const rowCount = await tx.workshopMovementRow.count({ where: { productId: id } })
				if (rowCount > 0 && isTongueProductName(existing.name) !== isTongueProductName(parsed.data.name)) {
					throw new WorkshopOperationError('Нельзя переименовать продукцию в «Язык» или из «Язык» после создания операций', 409)
				}
			}
			return tx.workshopProduct.update({ where: { id }, data: parsed.data })
		})
		return NextResponse.json({ product })
	} catch (error) {
		return workshopErrorResponse(error)
	}
}
