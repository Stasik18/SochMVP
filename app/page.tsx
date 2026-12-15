import { AppShell } from '@/components/app-shell'
import { prisma } from '@/lib/prisma'
import { categoryLabels, formatQuantityWithUnit } from '@/lib/format'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { DeleteProductButton } from '@/components/delete-product-button'
import { ProductNameEditButton } from '@/components/product-name-edit-button'
import { CollapsibleStockCategory } from '@/components/collapsible-stock-category'
import { StockFilter } from '@/components/stock-filter'
import { Prisma } from '@prisma/client'

export const dynamic = 'force-dynamic'

// Здесь задаётся порог низкого остатка (кг).
const lowStockThresholdKg = 400
// Здесь задаётся порог низкого остатка для остальных единиц.
const lowStockThresholdOtherUnits = 10
const stockFilters = [
	{ value: 'all', label: 'Все товары' },
	{ value: 'positive', label: 'Положительный остаток' },
	{ value: 'zero', label: 'Нулевой остаток' },
	{ value: 'low', label: 'Низкий остаток' },
] as const

type StockFilter = (typeof stockFilters)[number]['value']

export default async function StockPage({
	searchParams,
}: {
	searchParams: Promise<{ filter?: string }>
}) {
	const params = await searchParams
	const requestedFilter = params.filter
	const filter: StockFilter = stockFilters.some((option) => option.value === requestedFilter)
		? (requestedFilter as StockFilter)
		: 'all'
	const user = await getCurrentUser()
	const isAdmin = user?.role === 'ADMIN'
	const products = await prisma.product.findMany({
		where: { isActive: true },
		orderBy: [{ category: 'asc' }, { name: 'asc' }],
		include: {
			movements: { select: { type: true, quantity: true } },
			inventoryLots: { select: { remainingQuantity: true } },
			unallocatedStock: { select: { quantity: true } },
		},
	})
	const inventory = products.map((product) => {
		const income = product.movements
			.filter((movement) => movement.type === 'INCOME')
			.reduce((sum, movement) => sum + Number(movement.quantity), 0)
		const expense = product.movements
			.filter((movement) => movement.type === 'EXPENSE')
			.reduce((sum, movement) => sum + Number(movement.quantity), 0)
		const balance = product.inventoryLots.reduce(
			(sum, lot) => sum.plus(lot.remainingQuantity),
			product.unallocatedStock?.quantity ?? new Prisma.Decimal(0),
		)
		return { ...product, income, expense, balance: Number(balance) }
	})
	const filteredInventory = inventory.filter((product) => {
		switch (filter) {
			case 'positive':
				return product.balance > 0
			case 'zero':
				return product.balance === 0
			case 'low':
				if (product.balance === 0) return false
				return product.unit === 'KG'
					? product.balance < lowStockThresholdKg
					: product.balance < lowStockThresholdOtherUnits
			default:
				return true
		}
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
			<StockFilter value={filter} options={stockFilters} />
			{groups.map((category) => {
				const rows = filteredInventory
					.filter((product) => product.category === category)
					.sort((a, b) => a.name.localeCompare(b.name, 'ru'))
				return (
					<CollapsibleStockCategory
						key={`category-${category}`}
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
									{rows.map((product) => (
										<tr key={`product-${product.id}`}>
											<td className="stock-product-name">
												<strong className="stock-product-title" title={product.name}>
													{product.name}
												</strong>
											</td>
											<td className="qty numeric-cell">
												<span className="quantity-with-unit">
													{formatQuantityWithUnit(product.balance, product.unit)}
												</span>
											</td>
											<td className="numeric-cell">
												<span className="quantity-with-unit">
													{formatQuantityWithUnit(product.expense, product.unit)}
												</span>
											</td>
											<td className="numeric-cell">
												<span className="quantity-with-unit">
													{formatQuantityWithUnit(product.income, product.unit)}
												</span>
											</td>
											{isAdmin && (
												<td className="product-actions">
									<div className="product-admin-actions"><ProductNameEditButton productId={product.id} productName={product.name} />
													<DeleteProductButton productId={product.id} productName={product.name} />
									</div>
												</td>
											)}
										</tr>
									))}
									{rows.length === 0 && (
										<tr key={`empty-${category}`}>
											<td colSpan={isAdmin ? 5 : 4} className="empty">
												В этой категории нет товаров с выбранным остатком.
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
