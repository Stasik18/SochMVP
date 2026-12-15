'use client'

import { Fragment, useState } from 'react'
import type { Unit } from '@prisma/client'
import { ChevronDown } from 'lucide-react'
import { formatQuantityWithUnit } from '@/lib/format'
import { DeleteProductButton } from '@/components/delete-product-button'
import { ProductNameEditButton } from '@/components/product-name-edit-button'

type StockLotRow = {
	id: string
	number: string
	receivedAt: string
	initialQuantity: string
	remainingQuantity: string
}

export type StockProductRow = {
	id: string
	name: string
	unit: Unit
	balance: number
	income: number
	expense: number
	lots: StockLotRow[]
	unallocatedQuantity: string | null
}

function displayReceiptDate(value: string) {
	return new Intl.DateTimeFormat('ru-RU', {
		timeZone: 'Europe/Minsk', day: '2-digit', month: '2-digit', year: 'numeric',
	}).format(new Date(value))
}

export function StockProductRows({ products, isAdmin }: { products: StockProductRow[]; isAdmin: boolean }) {
	const [expandedProducts, setExpandedProducts] = useState<Set<string>>(() => new Set())

	function toggleProduct(productId: string) {
		setExpandedProducts((current) => {
			const next = new Set(current)
			if (next.has(productId)) next.delete(productId)
			else next.add(productId)
			return next
		})
	}

	return <>
		{products.map((product) => {
			const expanded = expandedProducts.has(product.id)
			const canExpand = product.lots.length > 1
			const detailsId = `stock-lots-${product.id}`
			return <Fragment key={`product-${product.id}`}>
				<tr>
					<td className="stock-product-name">
						<div className="stock-product-label">
							{canExpand && <button
								type="button"
								className="stock-lot-toggle"
								aria-label={`${expanded ? 'Скрыть' : 'Показать'} партии товара ${product.name}`}
								aria-expanded={expanded}
								aria-controls={detailsId}
								title={expanded ? 'Скрыть партии' : `Показать партии: ${product.lots.length}`}
								onClick={() => toggleProduct(product.id)}
							><ChevronDown size={16} aria-hidden="true" /></button>}
							<strong className="stock-product-title" title={product.name}>{product.name}</strong>
						</div>
					</td>
					<td className="qty numeric-cell"><span className="quantity-with-unit">{formatQuantityWithUnit(product.balance, product.unit)}</span></td>
					<td className="numeric-cell"><span className="quantity-with-unit">{formatQuantityWithUnit(product.expense, product.unit)}</span></td>
					<td className="numeric-cell"><span className="quantity-with-unit">{formatQuantityWithUnit(product.income, product.unit)}</span></td>
					{isAdmin && <td className="product-actions"><div className="product-admin-actions">
						<ProductNameEditButton productId={product.id} productName={product.name} />
						<DeleteProductButton productId={product.id} productName={product.name} />
					</div></td>}
				</tr>
				{canExpand && <tr id={detailsId} className="stock-lot-details-row" hidden={!expanded}>
					<td colSpan={isAdmin ? 5 : 4}>
						<div className="stock-lot-details-wrap">
							<table className="stock-lots-table">
								<thead><tr>
									<th>Номер партии</th>
									<th className="numeric-heading">Остаток партии</th>
									<th className="numeric-heading">Начальное количество</th>
									<th>Дата поступления</th>
								</tr></thead>
								<tbody>{product.lots.map((lot) => <tr key={`lot-${lot.id}`}>
									<td>{lot.number}</td>
									<td className="numeric-cell"><span className="quantity-with-unit">{formatQuantityWithUnit(lot.remainingQuantity, product.unit)}</span></td>
									<td className="numeric-cell"><span className="quantity-with-unit">{formatQuantityWithUnit(lot.initialQuantity, product.unit)}</span></td>
									<td>{displayReceiptDate(lot.receivedAt)}</td>
									</tr>)}
									{product.unallocatedQuantity !== null && Number(product.unallocatedQuantity) !== 0 && <tr className="stock-unallocated-row" key={`unallocated-${product.id}`}>
										<td>Старый остаток без партии</td>
										<td className="numeric-cell"><span className="quantity-with-unit">{formatQuantityWithUnit(product.unallocatedQuantity, product.unit)}</span></td>
										<td>—</td><td>—</td>
									</tr>}
								</tbody>
							</table>
						</div>
					</td>
				</tr>}
			</Fragment>
		})}
	</>
}
