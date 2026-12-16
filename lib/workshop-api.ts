import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { WorkshopCalculationError } from '@/lib/workshop-calculations'
import { WorkshopOperationError } from '@/lib/workshop-operations'

export function workshopErrorResponse(error: unknown) {
	if (error instanceof WorkshopCalculationError) {
		return NextResponse.json({ error: error.message }, { status: 400 })
	}
	if (error instanceof WorkshopOperationError) {
		return NextResponse.json({ error: error.message }, { status: error.status })
	}
	if (error instanceof Prisma.PrismaClientKnownRequestError) {
		if (error.code === 'P2002') return NextResponse.json({ error: 'Такая запись уже существует' }, { status: 409 })
		if (error.code === 'P2003' || error.code === 'P2014') return NextResponse.json({ error: 'Изменение конфликтует со связанными данными' }, { status: 409 })
		if (error.code === 'P2025') return NextResponse.json({ error: 'Запись не найдена' }, { status: 404 })
		if (error.code === 'P2021' || error.code === 'P2022') return NextResponse.json({ error: 'Схема базы данных не обновлена. Примените ожидающую Prisma-миграцию' }, { status: 503 })
		if (error.code === 'P2028' || error.code === 'P2034') return NextResponse.json({ error: 'Транзакция не завершена из-за конфликта. Обновите страницу и проверьте результат' }, { status: 409 })
	}
	return NextResponse.json({ error: 'Не удалось сохранить данные производственного учёта' }, { status: 500 })
}

export function noWorkshopAccess(user: { role: string } | null) {
	return NextResponse.json(
		{ error: user ? 'Нет доступа' : 'Не авторизован' },
		{ status: user ? 403 : 401 },
	)
}
