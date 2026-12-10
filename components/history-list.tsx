'use client'

import { useMemo, useState } from 'react'
import type { Category, MovementSource, Unit } from '@prisma/client'
import { MovementCommentEditor } from '@/components/movement-comment-editor'
import { MovementCancellationAction } from '@/components/movement-cancellation-action'
import {
	categoryLabels,
	DISPLAY_TIME_ZONE,
	formatDate,
	formatQuantity,
	unitLabels,
} from '@/lib/format'

export type HistoryEntry = {
	id: string
	kind: 'movement' | 'deletion'
	date: string
	type: 'INCOME' | 'EXPENSE' | 'ADJUSTMENT' | 'DELETION'
	category: Category
	productName: string
	quantity: number | null
	unit: Unit | null
	batch: string | null
	expiryDate: string | null
	employeeName: string
	comment: string | null
	source: MovementSource | null
	hasCancellation: boolean
	isCancelled: boolean
	isCorrectionReversal: boolean
	isCorrectionReplacement: boolean
}

type OperationFilter = 'all' | 'INCOME' | 'EXPENSE'

const categoryOptions = Object.entries(categoryLabels) as [Category, string][]
const operationLabels: Record<HistoryEntry['type'], string> = {
	INCOME: 'Приход',
	EXPENSE: 'Расход',
	ADJUSTMENT: 'Корректировка',
	DELETION: 'Удаление товара',
}
const historyDateFormatter = new Intl.DateTimeFormat('en-CA', {
	timeZone: DISPLAY_TIME_ZONE,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
})

function dateKey(value: string) {
	const parts = historyDateFormatter.formatToParts(new Date(value))
	const part = (type: 'year' | 'month' | 'day') =>
		parts.find((item) => item.type === type)?.value ?? ''
	return `${part('year')}-${part('month')}-${part('day')}`
}

function formatExpiryDate(value: string | null) {
	return value
		? new Intl.DateTimeFormat('ru-RU', { timeZone: DISPLAY_TIME_ZONE }).format(new Date(value))
		: '—'
}

export function HistoryList({ entries, isAdmin }: { entries: HistoryEntry[]; isAdmin: boolean }) {
	const [search, setSearch] = useState('')
	const [operation, setOperation] = useState<OperationFilter>('all')
	const [category, setCategory] = useState<Category | 'all'>('all')
	const [dateFrom, setDateFrom] = useState('')
	const [dateTo, setDateTo] = useState('')
	const filteredEntries = useMemo(() => {
		const searchTerm = search.trim().toLocaleLowerCase('ru-RU')

		return entries.filter((entry) => {
			if (searchTerm) {
				const matchesSearch = [entry.productName, entry.comment ?? '', entry.batch ?? ''].some(
					(value) => value.toLocaleLowerCase('ru-RU').includes(searchTerm),
				)
				if (!matchesSearch) return false
			}
			if (operation !== 'all' && entry.type !== operation) return false
			if (category !== 'all' && entry.category !== category) return false
			const entryDate = dateKey(entry.date)
			if (dateFrom && entryDate < dateFrom) return false
			if (dateTo && entryDate > dateTo) return false
			return true
		})
	}, [entries, search, operation, category, dateFrom, dateTo])
	const hasAdminActions = entries.some((entry) => canCancelMovement(entry, isAdmin))

	function resetFilters() {
		setSearch('')
		setOperation('all')
		setCategory('all')
		setDateFrom('')
		setDateTo('')
	}

	return (
		<section className="panel history-panel">
			<div className="history-filters" aria-label="Поиск и фильтры истории операций">
				<div className="field history-search-field">
					<label htmlFor="history-search">Поиск</label>
					<input
						id="history-search"
						type="search"
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						placeholder="Товар, комментарий или партия"
					/>
				</div>
				<div className="field">
					<label htmlFor="history-operation">Тип операции</label>
					<select
						id="history-operation"
						value={operation}
						onChange={(event) => setOperation(event.target.value as OperationFilter)}
					>
						<option value="all">Все типы</option>
						<option value="INCOME">Приход</option>
						<option value="EXPENSE">Расход</option>
					</select>
				</div>
				<div className="field">
					<label htmlFor="history-category">Категория</label>
					<select
						id="history-category"
						value={category}
						onChange={(event) => setCategory(event.target.value as Category | 'all')}
					>
						<option value="all">Все категории</option>
						{categoryOptions.map(([value, label]) => (
							<option key={value} value={value}>
								{label}
							</option>
						))}
					</select>
				</div>
				<div className="field">
					<label htmlFor="history-date-from">Дата начала</label>
					<input
						id="history-date-from"
						type="date"
						value={dateFrom}
						onChange={(event) => setDateFrom(event.target.value)}
					/>
				</div>
				<div className="field">
					<label htmlFor="history-date-to">Дата окончания</label>
					<input
						id="history-date-to"
						type="date"
						value={dateTo}
						onChange={(event) => setDateTo(event.target.value)}
					/>
				</div>
				<button className="btn secondary history-reset" type="button" onClick={resetFilters}>
					Сбросить
				</button>
			</div>
			<div className="history-results-count" aria-live="polite">
				Найдено операций: {filteredEntries.length}
			</div>
			<div className="table-wrap history-table-wrap">
				<table className="history-table">
					<thead>
						<tr>
							<th>Дата</th>
							<th>Операция</th>
							<th>Категория</th>
							<th>Товар</th>
							<th>Количество</th>
							<th>Партия</th>
							<th>Срок годности</th>
							<th>Сотрудник</th>
							<th>Комментарий</th>
							{hasAdminActions && <th>Действия</th>}
						</tr>
					</thead>
					<tbody>
						{filteredEntries.map((entry) => (
							<tr key={`${entry.kind}-${entry.id}`} className={entry.isCancelled ? 'history-row-cancelled' : undefined}>
								<td className="muted">{formatDate(entry.date)}</td>
								<td>
									<div className="history-operation-badges">
										<span className={`badge ${entry.type === 'INCOME' ? 'income' : 'expense'}`}>
											{operationLabels[entry.type]}
										</span>
										{entry.isCancelled && <span className="badge history-state-cancelled">Отменена</span>}
										{entry.isCorrectionReversal && <span className="badge history-state-correction">Корректировка</span>}
									</div>
								</td>
								<td>{categoryLabels[entry.category]}</td>
								<td>
									<strong>{entry.productName}</strong>
								</td>
								<td className="qty">
									{entry.quantity === null || entry.unit === null
										? '—'
										: `${entry.type === 'EXPENSE' ? '−' : '+'}${formatQuantity(entry.quantity)} ${unitLabels[entry.unit]}`}
								</td>
								<td>{entry.batch || '—'}</td>
								<td>{formatExpiryDate(entry.expiryDate)}</td>
								<td>{entry.employeeName}</td>
								<td className="history-comment-cell">
									{entry.kind === 'movement' && (
										<MovementCommentEditor
											movementId={entry.id}
											comment={entry.comment}
											isAdmin={isAdmin}
											isSystemComment={entry.isCorrectionReversal}
											readOnly={entry.isCancelled}
										/>
									)}
								</td>
								{hasAdminActions && (
									<td className="history-actions-cell">
										{canCancelMovement(entry, isAdmin) && (
											<MovementCancellationAction
												movementId={entry.id}
												productName={entry.productName}
												quantity={entry.quantity}
												unit={entry.unit}
												surface="table"
											/>
										)}
									</td>
								)}
							</tr>
						))}
						{filteredEntries.length === 0 && (
							<tr>
								<td colSpan={hasAdminActions ? 10 : 9} className="empty">
									По заданным условиям операций не найдено.
								</td>
							</tr>
						)}
					</tbody>
				</table>
			</div>
			<div className="history-cards">
				{filteredEntries.map((entry) => {
					const comment = entry.kind === 'movement' ? entry.comment : null
					const quantity =
						entry.quantity === null || entry.unit === null
							? '—'
							: `${entry.type === 'EXPENSE' ? '−' : '+'}${formatQuantity(entry.quantity)}\u00a0${unitLabels[entry.unit]}`
					return (
							<article className={`history-card${entry.isCancelled ? ' history-card-cancelled' : ''}`} key={`${entry.kind}-${entry.id}`}>
							<div className="history-card-head">
								<time className="muted" dateTime={entry.date}>
									{formatDate(entry.date)}
								</time>
								<div className="history-operation-badges">
									<span className={`badge ${entry.type === 'INCOME' ? 'income' : 'expense'}`}>
										{operationLabels[entry.type]}
									</span>
									{entry.isCancelled && <span className="badge history-state-cancelled">Отменена</span>}
									{entry.isCorrectionReversal && <span className="badge history-state-correction">Корректировка</span>}
								</div>
							</div>
							<dl className="history-card-details">
								<div>
									<dt>Категория</dt>
									<dd>{categoryLabels[entry.category]}</dd>
								</div>
								<div>
									<dt>Товар</dt>
									<dd>
										<strong>{entry.productName}</strong>
									</dd>
								</div>
								<div>
									<dt>Количество</dt>
									<dd className="qty">{quantity}</dd>
								</div>
								<div>
									<dt>Партия</dt>
									<dd>{entry.batch || '—'}</dd>
								</div>
								<div>
									<dt>Срок годности</dt>
									<dd>{formatExpiryDate(entry.expiryDate)}</dd>
								</div>
								<div>
									<dt>Сотрудник</dt>
									<dd>{entry.employeeName}</dd>
								</div>
								{(comment?.trim() || (entry.kind === 'movement' && isAdmin && !entry.isCancelled)) && (
									<div className="history-card-comment">
										<dt>Комментарий</dt>
										<dd>
											<MovementCommentEditor
												movementId={entry.id}
												comment={comment}
												isAdmin={isAdmin}
												isSystemComment={entry.isCorrectionReversal}
												readOnly={entry.isCancelled}
											/>
										</dd>
									</div>
								)}
								{canCancelMovement(entry, isAdmin) && (
									<div className="history-card-actions">
										<dt>Действия</dt>
										<dd>
											<MovementCancellationAction
												movementId={entry.id}
												productName={entry.productName}
												quantity={entry.quantity}
												unit={entry.unit}
												surface="card"
											/>
										</dd>
									</div>
								)}
							</dl>
						</article>
					)
				})}
				{filteredEntries.length === 0 && (
					<p className="history-empty">По заданным условиям операций не найдено.</p>
				)}
			</div>
		</section>
	)
}

function canCancelMovement(
	entry: HistoryEntry,
	isAdmin: boolean,
): entry is HistoryEntry & {
	kind: 'movement'
	source: MovementSource
	quantity: number
	unit: Unit
	type: 'INCOME' | 'EXPENSE'
} {
	const isActiveManual = entry.source === 'MANUAL' && !entry.isCorrectionReplacement
	const isActiveReplacement = entry.source === 'CORRECTION' && entry.isCorrectionReplacement
	return (
		isAdmin &&
		entry.kind === 'movement' &&
		(isActiveManual || isActiveReplacement) &&
		!entry.hasCancellation &&
		!entry.isCorrectionReversal &&
		(entry.type === 'INCOME' || entry.type === 'EXPENSE')
	)
}
