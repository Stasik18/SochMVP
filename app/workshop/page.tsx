import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/app-shell'
import { WorkshopDayCreateForm } from '@/components/workshop-day-create-form'
import { WorkshopProductManager } from '@/components/workshop-product-manager'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const statusLabels = {
	DRAFT: 'Черновик',
	REVIEW_REQUIRED: 'Требуется проверка',
	CONFIRMED: 'Подтверждена',
	CANCELLED: 'Отменена',
} as const

function todayInMinsk() {
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone: 'Europe/Minsk', year: 'numeric', month: '2-digit', day: '2-digit',
	}).formatToParts(new Date())
	const part = (type: 'year' | 'month' | 'day') => parts.find((item) => item.type === type)?.value ?? ''
	return `${part('year')}-${part('month')}-${part('day')}`
}

function formatDay(date: Date) {
	return new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })
		.format(new Date(`${date.toISOString().slice(0, 10)}T00:00:00.000Z`))
}

export default async function WorkshopDaysPage() {
	const user = await getCurrentUser()
	if (!user) redirect('/login')
	const [days, products] = await Promise.all([
		prisma.workshopMovementDay.findMany({
			orderBy: { date: 'desc' },
			include: { createdBy: { select: { name: true } }, _count: { select: { rows: true } } },
		}),
			user.role !== 'VIEWER'
			? prisma.workshopProduct.findMany({
				orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
				include: { _count: { select: { rows: true } } },
			})
			: Promise.resolve([]),
	])
	const canCreate = user.role !== 'VIEWER'

	return (
		<AppShell active="workshop">
			<div className="topbar">
				<div>
					<h1>Движение внутри цеха</h1>
					<div className="subtitle">Производственные операции по датам. Данные не меняют складские остатки.</div>
				</div>
			</div>
			{canCreate && <WorkshopDayCreateForm today={todayInMinsk()} />}
			<section className="panel workshop-days-panel">
				<div className="panel-head"><h2 className="panel-title">Карточки по датам</h2></div>
				{days.length ? (
					<div className="workshop-day-list">
						{days.map((day) => (
							<Link className="workshop-day-card" href={`/workshop/${day.id}`} key={day.id}>
								<div className="workshop-day-card-main">
									<strong>{formatDay(day.date)}</strong>
									<span>{day._count.rows} операций · автор: {day.createdBy.name}</span>
									<span>Изменена: {new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Minsk' }).format(day.updatedAt)}</span>
								</div>
								<span className={`workshop-status workshop-status-${day.status.toLowerCase()}`}>{statusLabels[day.status]}</span>
							</Link>
						))}
					</div>
				) : <p className="workshop-empty">Карточек пока нет. Создайте карточку за нужную дату.</p>}
			</section>
			{user.role !== 'VIEWER' && <WorkshopProductManager products={products} canManage={user.role === 'ADMIN'} />}
		</AppShell>
	)
}
