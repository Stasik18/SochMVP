import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { lockProductRows } from '@/lib/movement-operations'
import { workshopRenameChangesCalculation } from '@/lib/workshop-product-name'

const renameSchema = z.object({ name: z.string().trim().min(1).max(120) }).strict()

class WorkshopProductRenameError extends Error {}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role !== 'ADMIN') return NextResponse.json({ error: 'Нет доступа' }, { status: 403 })
	const parsed = renameSchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Укажите корректное название товара' }, { status: 400 })
	const { id } = await params
	try {
		const product = await prisma.$transaction(async (tx) => {
			if (!(await lockProductRows(tx, [id])).length) return null
			const current = await tx.product.findUnique({ where: { id } })
			if (!current) return null
			if (current.name !== parsed.data.name && current.category === 'RAW_MATERIAL') {
				const workshopRows = await tx.workshopMovementRow.count({ where: { productId: id } })
				if (workshopRows > 0 && workshopRenameChangesCalculation(current.name, parsed.data.name)) {
					throw new WorkshopProductRenameError('Для товара с производственной историей нельзя менять признак «Язык» переименованием')
				}
			}
			return tx.product.update({ where: { id }, data: { name: parsed.data.name } })
		})
		if (!product) return NextResponse.json({ error: 'Товар не найден' }, { status: 404 })
		return NextResponse.json({ product: { id: product.id, name: product.name } })
	} catch (error) {
		if (error instanceof WorkshopProductRenameError) return NextResponse.json({ error: error.message }, { status: 409 })
		if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return NextResponse.json({ error: 'Товар с таким названием уже существует в категории' }, { status: 409 })
		return NextResponse.json({ error: 'Не удалось изменить название товара' }, { status: 500 })
	}
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role !== 'ADMIN') {
		return NextResponse.json({ error: 'Нет доступа' }, { status: 403 })
	}

	const { id } = await params
	const product = await prisma.product.findUnique({ where: { id }, select: { id: true, isActive: true } })
	if (!product) return NextResponse.json({ error: 'Товар не найден' }, { status: 404 })
	if (!product.isActive) return NextResponse.json({ error: 'Товар уже удалён из остатков' }, { status: 409 })

	// Keep movement history and its foreign keys intact; archived products no longer appear in stock.
	await prisma.$transaction([
		// Provide the instant explicitly so the timezone-less PostgreSQL default cannot shift it.
		prisma.productDeletion.create({ data: { productId: id, userId: user.id, createdAt: new Date() } }),
		prisma.product.update({ where: { id }, data: { isActive: false } }),
	])
	return NextResponse.json({ success: true })
}
