import { getCurrentUser } from '@/lib/auth'
import { getWorkshopDay, workshopDayView } from '@/lib/workshop-operations'
import { exportWorkshopDayExcel } from '@/lib/workshop-excel-export'

export const runtime = 'nodejs'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user) return Response.json({ error: 'Не авторизован' }, { status: 401 })
	const { id } = await params
	const day = await getWorkshopDay(id)
	if (!day) return Response.json({ error: 'Карточка не найдена' }, { status: 404 })
	const buffer = exportWorkshopDayExcel(workshopDayView(day))
	return new Response(new Uint8Array(buffer), {
		headers: {
			'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'Content-Disposition': `attachment; filename="workshop-${day.date.toISOString().slice(0, 10)}.xlsx"`,
			'Cache-Control': 'private, no-store',
		},
	})
}
