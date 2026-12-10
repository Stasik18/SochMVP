import { AppShell } from '@/components/app-shell'
import { HistoryList, type HistoryEntry } from '@/components/history-list'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

export default async function HistoryPage() {
	const user = await getCurrentUser()
	const isAdmin = user?.role === 'ADMIN'
	const [movements, deletions] = await Promise.all([
		prisma.movement.findMany({
			orderBy: { createdAt: 'desc' },
			take: 500,
			include: {
				product: true,
				user: { select: { name: true } },
				correctionAsOriginal: { select: { id: true, action: true } },
				correctionAsReversal: { select: { id: true } },
				correctionAsReplacement: { select: { id: true } },
			},
		}),
		prisma.productDeletion.findMany({
			orderBy: { createdAt: 'desc' },
			take: 500,
			include: { product: true, user: { select: { name: true } } },
		}),
	])
	const entries = [
		...movements.map((item) => ({ kind: 'movement' as const, date: item.createdAt, item })),
		...deletions.map((item) => ({ kind: 'deletion' as const, date: item.createdAt, item })),
	].sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 500)
	const historyEntries: HistoryEntry[] = entries.map((entry) => {
		if (entry.kind === 'deletion') {
			return {
				id: entry.item.id,
				kind: 'deletion',
				date: entry.date.toISOString(),
				type: 'DELETION',
				category: entry.item.product.category,
				productName: entry.item.product.name,
				quantity: null,
				unit: null,
				batch: null,
				expiryDate: null,
				employeeName: entry.item.user.name,
				comment: null,
				source: null,
				hasCancellation: false,
				isCancelled: false,
				isCorrectionReversal: false,
				isCorrectionReplacement: false,
			}
		}

		return {
			id: entry.item.id,
			kind: 'movement',
			date: entry.date.toISOString(),
			type: entry.item.type,
			category: entry.item.product.category,
			productName: entry.item.product.name,
			quantity: Number(entry.item.quantity),
			unit: entry.item.product.unit,
			batch: entry.item.batch,
			expiryDate: entry.item.expiryDate?.toISOString() ?? null,
			employeeName: entry.item.user.name,
			comment: entry.item.comment,
			source: entry.item.source,
			hasCancellation: Boolean(entry.item.correctionAsOriginal),
			isCancelled: entry.item.correctionAsOriginal?.action === 'CANCEL',
			isCorrectionReversal: Boolean(entry.item.correctionAsReversal),
			isCorrectionReplacement: Boolean(entry.item.correctionAsReplacement),
		}
	})

	return (
		<AppShell active="history">
			<div className="topbar">
				<div>
					<h1>История операций</h1>
					<div className="subtitle">Последние 500 движений и изменений товаров.</div>
				</div>
				<a className="btn secondary" href="/api/movements/export">Экспорт CSV</a>
			</div>
			<HistoryList entries={historyEntries} isAdmin={isAdmin} />
		</AppShell>
	)
}
