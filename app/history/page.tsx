import { AppShell } from '@/components/app-shell'
import { prisma } from '@/lib/prisma'
import { categoryLabels, formatDate, formatQuantity, unitLabels } from '@/lib/format'

export const dynamic = 'force-dynamic'

export default async function HistoryPage() {
	const [movements, deletions] = await Promise.all([
		prisma.movement.findMany({
			orderBy: { createdAt: 'desc' },
			take: 500,
			include: { product: true, user: { select: { name: true } } },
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

	return (
		<AppShell active="history">
			<div className="topbar">
				<div>
					<h1>История операций</h1>
					<div className="subtitle">Последние 500 движений и изменений товаров.</div>
				</div>
				<a className="btn secondary" href="/api/movements/export">Экспорт CSV</a>
			</div>
			<section className="panel">
				<div className="table-wrap">
					<table>
						<thead>
							<tr><th>Дата</th><th>Операция</th><th>Категория</th><th>Товар</th><th>Количество</th><th>Партия</th><th>Срок годности</th><th>Сотрудник</th></tr>
						</thead>
						<tbody>
							{entries.map((entry) => entry.kind === 'deletion' ? (
								<tr key={`deletion-${entry.item.id}`}>
									<td className="muted">{formatDate(entry.date)}</td>
									<td><span className="badge expense">Удаление товара</span></td>
									<td>{categoryLabels[entry.item.product.category]}</td>
									<td><strong>{entry.item.product.name}</strong></td>
									<td>—</td><td>—</td><td>—</td>
									<td>{entry.item.user.name}</td>
								</tr>
							) : (
								<tr key={`movement-${entry.item.id}`}>
									<td className="muted">{formatDate(entry.date)}</td>
									<td><span className={`badge ${entry.item.type === 'INCOME' ? 'income' : 'expense'}`}>
										{entry.item.type === 'INCOME' ? 'Приход' : entry.item.type === 'EXPENSE' ? 'Расход' : 'Корректировка'}
									</span></td>
									<td>{categoryLabels[entry.item.product.category]}</td>
									<td><strong>{entry.item.product.name}</strong></td>
									<td className="qty">{entry.item.type === 'EXPENSE' ? '−' : '+'}{formatQuantity(Number(entry.item.quantity))} {unitLabels[entry.item.product.unit]}</td>
									<td>{entry.item.batch || '—'}</td>
									<td>{entry.item.expiryDate ? new Intl.DateTimeFormat('ru-RU').format(entry.item.expiryDate) : '—'}</td>
									<td>{entry.item.user.name}</td>
								</tr>
							))}
							{entries.length === 0 && <tr><td colSpan={8} className="empty">Операций пока нет.</td></tr>}
						</tbody>
					</table>
				</div>
			</section>
		</AppShell>
	)
}
