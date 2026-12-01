import { AppShell } from '@/components/app-shell'
import { prisma } from '@/lib/prisma'
import { categoryLabels, formatQuantity, unitLabels } from '@/lib/format'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { DeleteProductButton } from '@/components/delete-product-button'

export const dynamic = 'force-dynamic'

export default async function StockPage() {
	const user = await getCurrentUser()
	const isAdmin = user?.role === 'ADMIN'
	const products = await prisma.product.findMany({
		where: { isActive: true },
		orderBy: [{ category: 'asc' }, { name: 'asc' }],
		include: { movements: { select: { type: true, quantity: true } } },
	})
	const groups = ['PACKAGING', 'SPICES', 'PRODUCTS'] as const
	const totals = products.reduce(
		(acc, p) => {
			for (const m of p.movements) {
				const q = Number(m.quantity)
				if (m.type === 'INCOME') acc.income += q
				else if (m.type === 'EXPENSE') acc.expense += q
				else acc.adjustment += q
			}
			return acc
		},
		{ income: 0, expense: 0, adjustment: 0 },
	)
	return (
		<AppShell active="stock">
			<div className="topbar">
				<div>
					<h1>Остатки</h1>
					<div className="subtitle">Сводная таблица текущих остатков по трём категориям.</div>
				</div>
				<div className="actions">
					<Link className="btn secondary" href="/history">
						История
					</Link>
					<Link className="btn" href="/movement">
						+ Новое движение
					</Link>
				</div>
			</div>
			<div className="cards">
				<div className="stat">
					<div className="stat-label">Позиций в учёте</div>
					<div className="stat-value">{products.length}</div>
					<div className="stat-note">Активные товары</div>
				</div>
				<div className="stat">
					<div className="stat-label">Всего приходов</div>
					<div className="stat-value">{formatQuantity(totals.income)} </div>
					<div className="stat-note">В учётных единицах</div>
				</div>
				<div className="stat">
					<div className="stat-label">Всего расходов</div>
					<div className="stat-value">{formatQuantity(totals.expense)}</div>
					<div className="stat-note">В учётных единицах</div>
				</div>
			</div>
			{groups.map((category) => {
				const rows = products.filter((p) => p.category === category)
				return (
					<section className="panel" key={category}>
						<div className="panel-head">
							<div>
								<div className="section-label">
									<span className="dot" />
									{categoryLabels[category]}
								</div>
								<div className="panel-sub">{rows.length} товарных позиций</div>
							</div>
							<Link href="/movement" className="btn secondary">
								Добавить движение
							</Link>
						</div>
						<div className="table-wrap">
							<table>
								<thead>
									<tr>
										<th>Наименование</th>
										<th>Ед. изм.</th>
										<th>Приход</th>
										<th>Расход</th>
										<th>Остаток</th>
									{isAdmin && <th aria-label="Действия" />}
									</tr>
								</thead>
								<tbody>
									{rows.map((p) => {
										const income = p.movements
											.filter((m) => m.type === 'INCOME')
											.reduce((s, m) => s + Number(m.quantity), 0)
										const expense = p.movements
											.filter((m) => m.type === 'EXPENSE')
											.reduce((s, m) => s + Number(m.quantity), 0)
										const adjustment = p.movements
											.filter((m) => m.type === 'ADJUSTMENT')
											.reduce((s, m) => s + Number(m.quantity), 0)
										const balance = income - expense + adjustment
										return (
											<tr key={p.id}>
												<td>
													<strong>{p.name}</strong>
												</td>
												<td className="muted">{unitLabels[p.unit]}</td>
												<td>{formatQuantity(income)}</td>
												<td>{formatQuantity(expense)}</td>
												<td className="qty">
													{formatQuantity(balance)} {unitLabels[p.unit]}
												</td>
												{isAdmin && <td className="product-actions"><DeleteProductButton productId={p.id} productName={p.name} /></td>}
											</tr>
										)
									})}
									{rows.length === 0 && (
										<tr>
												<td colSpan={isAdmin ? 6 : 5} className="empty">
												В этой категории пока нет товаров. Добавь первый товар через форму движения.
											</td>
										</tr>
									)}
								</tbody>
							</table>
						</div>
					</section>
				)
			})}
		</AppShell>
	)
}
