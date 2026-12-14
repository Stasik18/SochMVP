import { NextResponse } from 'next/server'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess, workshopErrorResponse } from '@/lib/workshop-api'
import { prisma } from '@/lib/prisma'

const createDaySchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict()

export async function GET() {
	const user = await getCurrentUser()
	if (!user) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 })
	const days = await prisma.workshopMovementDay.findMany({
		orderBy: { date: 'desc' },
		include: {
			createdBy: { select: { id: true, name: true } },
			_count: { select: { rows: true } },
		},
	})
	return NextResponse.json({ days })
}

export async function POST(request: Request) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER') return noWorkshopAccess(user)
	const parsed = createDaySchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return NextResponse.json({ error: 'Укажите дату карточки' }, { status: 400 })
	const date = new Date(`${parsed.data.date}T00:00:00.000Z`)
	if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== parsed.data.date) {
		return NextResponse.json({ error: 'Укажите существующую календарную дату' }, { status: 400 })
	}
	try {
		const day = await prisma.workshopMovementDay.create({ data: { date, createdById: user.id } })
		return NextResponse.json({ day }, { status: 201 })
	} catch (error) {
		if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
			return NextResponse.json({ error: 'Карточка за эту дату уже существует' }, { status: 409 })
		}
		return workshopErrorResponse(error)
	}
}
