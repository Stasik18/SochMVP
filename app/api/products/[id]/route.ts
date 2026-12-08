import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'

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
