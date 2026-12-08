import { AppShell } from '@/components/app-shell'
import { MovementCommentEditor } from '@/components/movement-comment-editor'
import { prisma } from '@/lib/prisma'
import { categoryLabels, DISPLAY_TIME_ZONE, formatDate, formatQuantity, unitLabels } from '@/lib/format'
import { getCurrentUser } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export default async function HistoryPage() {
	const user = await getCurrentUser()
	const isAdmin = user?.role === 'ADMIN'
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
			<section className="panel history-panel">
				<div className="table-wrap history-table-wrap">
					<table className="history-table">
						<thead>
							<tr><th>Дата</th><th>Операция</th><th>Категория</th><th>Товар</th><th>Количество</th><th>Партия</th><th>Срок годности</th><th>Сотрудник</th><th>Комментарий</th></tr>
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
									<td className="history-comment-cell" />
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
									<td>{entry.item.expiryDate ? new Intl.DateTimeFormat('ru-RU', { timeZone: DISPLAY_TIME_ZONE }).format(entry.item.expiryDate) : '—'}</td>
									<td>{entry.item.user.name}</td>
									<td className="history-comment-cell">
										<MovementCommentEditor movementId={entry.item.id} comment={entry.item.comment} isAdmin={isAdmin} />
									</td>
								</tr>
							))}
							{entries.length === 0 && <tr><td colSpan={9} className="empty">Операций пока нет.</td></tr>}
						</tbody>
					</table>
				</div>
				<div className="history-cards">
					{entries.map((entry) => {
						const isDeletion = entry.kind === 'deletion'
						const product = entry.item.product
						const operationLabel = isDeletion
							? 'Удаление товара'
							: entry.item.type === 'INCOME'
								? 'Приход'
								: entry.item.type === 'EXPENSE'
									? 'Расход'
									: 'Корректировка'
						const quantity = isDeletion
							? '—'
							: `${entry.item.type === 'EXPENSE' ? '−' : '+'}${formatQuantity(Number(entry.item.quantity))}\u00a0${unitLabels[product.unit]}`
						const batch = isDeletion ? '—' : entry.item.batch || '—'
						const expiryDate = isDeletion
							? '—'
							: entry.item.expiryDate
								? new Intl.DateTimeFormat('ru-RU', { timeZone: DISPLAY_TIME_ZONE }).format(entry.item.expiryDate)
								: '—'
						const employee = entry.item.user.name
						const comment = entry.kind === 'movement' ? entry.item.comment : null

						return (
							<article className="history-card" key={`${entry.kind}-${entry.item.id}`}>
								<div className="history-card-head">
									<time className="muted" dateTime={entry.date.toISOString()}>{formatDate(entry.date)}</time>
									<span className={`badge ${!isDeletion && entry.item.type === 'INCOME' ? 'income' : 'expense'}`}>
										{operationLabel}
									</span>
								</div>
								<dl className="history-card-details">
									<div><dt>Категория</dt><dd>{categoryLabels[product.category]}</dd></div>
									<div><dt>Товар</dt><dd><strong>{product.name}</strong></dd></div>
									<div><dt>Количество</dt><dd className="qty">{quantity}</dd></div>
									<div><dt>Партия</dt><dd>{batch}</dd></div>
									<div><dt>Срок годности</dt><dd>{expiryDate}</dd></div>
									<div><dt>Сотрудник</dt><dd>{employee}</dd></div>
									{(comment?.trim() || (entry.kind === 'movement' && isAdmin)) && (
										<div className="history-card-comment"><dt>Комментарий</dt><dd><MovementCommentEditor movementId={entry.kind === 'movement' ? entry.item.id : ''} comment={comment} isAdmin={isAdmin} /></dd></div>
									)}
								</dl>
							</article>
						)
					})}
					{entries.length === 0 && <p className="history-empty">Операций пока нет.</p>}
				</div>
			</section>
		</AppShell>
	)
}
