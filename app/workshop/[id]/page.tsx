import { notFound, redirect } from 'next/navigation'
import { AppShell } from '@/components/app-shell'
import { WorkshopDayDetail } from '@/components/workshop-day-detail'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getWorkshopDay, workshopDayView } from '@/lib/workshop-operations'

export const dynamic = 'force-dynamic'

export default async function WorkshopDayPage({ params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user) redirect('/login')
	const { id } = await params
	const dayRecord = await getWorkshopDay(id)
	if (!dayRecord) notFound()
	const products = await prisma.product.findMany({
		where: {
			category: 'RAW_MATERIAL',
			OR: [
				{ isActive: true },
				{ workshopRows: { some: { dayId: id } } },
			],
		},
		orderBy: { name: 'asc' },
	})
	const producedProducts = await prisma.product.findMany({
		where: {
			category: 'PRODUCTS',
			OR: [
				{ isActive: true },
				{ workshopProducedRows: { some: { dayId: id } } },
			],
		},
		orderBy: { name: 'asc' },
	})
	const activeProducts = products.filter((product) => product.isActive || dayRecord.rows.some((row) => row.productId === product.id))
	const activeProducedProducts = producedProducts.filter((product) => product.isActive || dayRecord.rows.some((row) => row.producedProductId === product.id))
	return (
		<AppShell active="workshop">
			<WorkshopDayDetail
				initialDay={workshopDayView(dayRecord, user.role !== 'VIEWER')}
				products={activeProducts.map(({ id: productId, name, isActive }) => ({ id: productId, name, isActive }))}
				producedProducts={activeProducedProducts.map(({ id: productId, name, isActive }) => ({ id: productId, name, isActive }))}
				role={user.role}
				isAdmin={user.role === 'ADMIN'}
			/>
		</AppShell>
	)
}
