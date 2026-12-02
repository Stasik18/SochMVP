import { AppShell } from '@/components/app-shell'
import { prisma } from '@/lib/prisma'
import { categoryLabels, formatQuantityWithUnit } from '@/lib/format'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { DeleteProductButton } from '@/components/delete-product-button'
import { CollapsibleStockCategory } from '@/components/collapsible-stock-category'

export const dynamic = 'force-dynamic'

export default async function StockPage() {
	const user = await getCurrentUser()
	const isAdmin = user?.role === 'ADMIN'
	const products = await prisma.product.findMany({
		where: { isActive: true },
		orderBy: [{ category: 'asc' }, { name: 'asc' }],
		include: { movements: { select: { type: true, quantity: true } } },
	})
	const groups = ['PACKAGING', 'SPICES', 'PRODUCTS', 'RAW_MATERIAL'] as const
	return (
		<AppShell active="stock">
			<div className="topbar">
				<div>
					<h1>Остатки</h1>
					<div className="subtitle">Сводная таблица текущих остатков по категориям.</div>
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
			{groups.map((category) => {
				const rows = products.filter((p) => p.category === category)
				return (
					<CollapsibleStockCategory
						key={category}
						category={category}
						label={categoryLabels[category]}
						count={rows.length}
						action={
							<Link href="/movement" className="btn secondary">
								Добавить движение
							</Link>
						}
					>
						<div
							className="table-wrap stock-table-wrap"
							role="region"
							aria-label={`${categoryLabels[category]}: товары и остатки`}
							tabIndex={0}
						>
							<table className={`stock-table${isAdmin ? ' with-actions' : ''}`}>
								<colgroup>
									<col className="stock-name-column" />
									<col className="stock-number-column stock-balance-column" />
									<col className="stock-number-column stock-expense-column" />
									<col className="stock-number-column stock-income-column" />
									{isAdmin && <col className="stock-actions-column" />}
								</colgroup>
								<thead>
									<tr>
										<th>Наименование</th>
										<th className="numeric-heading">Остаток</th>
										<th className="numeric-heading">Расход</th>
										<th className="numeric-heading">Приход</th>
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
												<td className="stock-product-name">
													<strong className="stock-product-title" title={p.name}>{p.name}</strong>
												</td>
												<td className="qty numeric-cell"><span className="quantity-with-unit">{formatQuantityWithUnit(balance, p.unit)}</span></td>
												<td className="numeric-cell"><span className="quantity-with-unit">{formatQuantityWithUnit(expense, p.unit)}</span></td>
												<td className="numeric-cell"><span className="quantity-with-unit">{formatQuantityWithUnit(income, p.unit)}</span></td>
												{isAdmin && (
													<td className="product-actions">
														<DeleteProductButton productId={p.id} productName={p.name} />
													</td>
												)}
											</tr>
										)
									})}
									{rows.length === 0 && (
										<tr>
											<td colSpan={isAdmin ? 5 : 4} className="empty">
												В этой категории пока нет товаров. Добавь первый товар через форму движения.
											</td>
										</tr>
									)}
								</tbody>
							</table>
						</div>
					</CollapsibleStockCategory>
				)
			})}
		</AppShell>
	)
}
