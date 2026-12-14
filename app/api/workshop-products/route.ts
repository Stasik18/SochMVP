import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { prisma } from '@/lib/prisma'

const productSchema = z.object({
	name: z.string().trim().min(1).max(120),
	sortOrder: z.number().int().min(0).max(10000).optional(),
}).strict()

export async function GET() {
	const user = await getCurrentUser()
	if (!user) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 })
	const products = await prisma.workshopProduct.findMany({
		orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
		include: { _count: { select: { rows: true } } },
	})
	return NextResponse.json({ products })
}

export async function POST(request: Request) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER') return noWorkshopAccess(user)
	const parsed = productSchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Проверьте название и тип расчёта' }, { status: 400 })
	try {
		const product = await prisma.workshopProduct.create({ data: parsed.data })
		return NextResponse.json({ product }, { status: 201 })
	} catch (error) {
		return workshopErrorResponse(error)
	}
}
