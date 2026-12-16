'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import type { UserRole } from '@prisma/client'
import type { WorkshopDayView } from '@/lib/workshop-operations'
import { isTongueProductName } from '@/lib/workshop-product-name'
import { deriveWorkshopCleanWeight } from '@/lib/workshop-import-validation'
import { WorkshopLotAllocationEditor } from '@/components/workshop-lot-allocation-editor'

type ProductOption = { id: string; name: string; isActive: boolean }
type DayRow = WorkshopDayView['rows'][number]

const statusLabels = {
	DRAFT: 'Черновик',
	REVIEW_REQUIRED: 'Требуется проверка',
	CONFIRMED: 'Подтверждена',
	CANCELLED: 'Отменена',
} as const

const auditLabels: Record<string, string> = {
	ROW_ADDED: 'Добавлена строка',
	ROW_UPDATED: 'Изменена строка',
	ROW_DELETED: 'Удалена строка',
	CONFIRMED: 'Карточка подтверждена',
	CONFIRMED_EDIT: 'Изменена подтверждённая карточка',
	CANCELLED: 'Карточка отменена',
	LOT_ALLOCATION_ASSIGNED: 'Назначены партии сырья',
}

function displayWeight(value: string | null | undefined) {
	if (value === null || value === undefined) return '—'
	const numeric = Number(value)
	return Number.isFinite(numeric)
		? numeric.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
		: '—'
}

function displayDate(value: string) {
	return new Intl.DateTimeFormat('ru-RU', {
		timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric',
	}).format(new Date(`${value}T00:00:00.000Z`))
}

function createClientRequestId() {
	if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
	return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
		const random = Math.floor(Math.random() * 16)
		return (char === 'x' ? random : (random & 0x3) | 0x8).toString(16)
	})
}

type AuditSnapshotRow = {
	id: string
	rowNumber: number
	productName: string
	producedProductName?: string | null
	inputGross: string | null
	tareWeight: string | null
	injectorGross: string | null
	injectorNet: string | null
	massageGross: string | null
	inputNet: string | null
	massageNet: string | null
}

function auditRows(snapshot: unknown): AuditSnapshotRow[] {
	if (!snapshot || typeof snapshot !== 'object' || !('rows' in snapshot) || !Array.isArray(snapshot.rows)) return []
	return snapshot.rows.filter((row): row is AuditSnapshotRow => Boolean(row && typeof row === 'object' && 'id' in row && 'productName' in row))
}

function auditFields(row: AuditSnapshotRow) {
	const inputNet = row.inputNet ?? (row.inputGross === null || row.tareWeight === null ? null : String(Number(row.inputGross) - Number(row.tareWeight)))
	const injectorNet = row.injectorNet ?? (row.injectorGross === null || row.tareWeight === null ? null : String(Number(row.injectorGross) - Number(row.tareWeight)))
	const massageNet = row.massageNet ?? (row.massageGross === null || row.tareWeight === null ? null : String(Number(row.massageGross) - Number(row.tareWeight)))
	return [
		['Грязный вход', row.inputGross],
		['Тара', row.tareWeight],
		['Чистый вход', inputNet],
		['Грязный вес после инъектора', row.injectorGross],
		['Чистый вес после инъектора', injectorNet],
		['Грязный вес после массажёра', row.massageGross],
		['Чистый вес после массажёра', massageNet],
	] as const
}

function auditWeight(value: string | null) {
	if (value === null) return null
	const numeric = Number(value)
	return Number.isFinite(numeric) ? `${numeric.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} кг` : null
}

function auditLabel(audit: WorkshopDayView['audits'][number]) {
	if (audit.action === 'LOT_ALLOCATION_ASSIGNED' && audit.reason?.startsWith('Администратор пропустил распределение партий')) {
		return 'Пропущено распределение партий'
	}
	return auditLabels[audit.action] ?? 'Изменение карточки'
}

function auditDescription(audit: WorkshopDayView['audits'][number]) {
	if (audit.action === 'LOT_ALLOCATION_ASSIGNED' && audit.reason?.startsWith('Администратор пропустил распределение партий')) {
		const rowNumber = audit.reason?.match(/операции №(\d+)/)?.[1]
		return [{ label: 'Событие', value: rowNumber ? `Для операции №${rowNumber} пропущено распределение партий` : 'Распределение партий пропущено для операции' }]
	}
	if (audit.action === 'LOT_ALLOCATION_ASSIGNED') {
		const describe = (snapshot: unknown) => {
			if (!snapshot || typeof snapshot !== 'object' || !('allocations' in snapshot) || !Array.isArray(snapshot.allocations)) return 'Нет назначений'
			const allocations = snapshot.allocations.filter((item): item is { lotNumber?: string | null; quantity: string; unallocatedStockId?: string | null } => Boolean(item && typeof item === 'object' && 'quantity' in item))
			if (!allocations.length) return 'Нет назначений'
			return allocations.map((item) => `${item.lotNumber ? `Партия №${item.lotNumber}` : 'Старый остаток без партии'} — ${item.quantity} кг`).join('; ')
		}
		return [
			{ label: 'До изменения', value: describe(audit.before) },
			{ label: 'После изменения', value: describe(audit.after) },
		]
	}
	const before = auditRows(audit.before)
	const after = auditRows(audit.after)
	const beforeById = new Map(before.map((row) => [row.id, row]))
	const afterById = new Map(after.map((row) => [row.id, row]))
	const added = after.filter((row) => !beforeById.has(row.id))
	const removed = before.filter((row) => !afterById.has(row.id))
	const changed = before.filter((row) => afterById.has(row.id) && JSON.stringify(row) !== JSON.stringify(afterById.get(row.id)))
	const details: Array<{ label: string; value: string }> = []

	if (audit.action === 'CONFIRMED') {
		const bypassedRow = audit.reason?.match(/Операция №(\d+) подтверждена без распределения партий/)
		return [{
			label: 'Событие',
			value: bypassedRow
				? `Операция №${bypassedRow[1]} подтверждена без партий; прежние списания не менялись`
				: 'Карточка подтверждена',
		}]
	}
	if (audit.action === 'CANCELLED') return [{ label: 'Событие', value: 'Карточка отменена' }]
	const effectiveAction = audit.action === 'CONFIRMED_EDIT'
		? added.length ? 'ROW_ADDED' : removed.length ? 'ROW_DELETED' : 'ROW_UPDATED'
		: audit.action
	const row = effectiveAction === 'ROW_ADDED' ? added[0] : effectiveAction === 'ROW_DELETED' ? removed[0] : changed[0] ?? added[0] ?? removed[0]
	if (!row) return [{ label: 'Событие', value: auditLabel(audit) }]
	if (effectiveAction !== 'ROW_UPDATED') {
		details.push({ label: 'Продукция', value: row.productName }, { label: 'Номер операции', value: String(row.rowNumber) })
		if (row.producedProductName) details.push({ label: 'Произведённая продукция', value: row.producedProductName })
		for (const [label, value] of auditFields(row)) {
			const formatted = auditWeight(value)
			if (formatted) details.push({ label, value: formatted })
		}
		return details
	}
	const oldRow = beforeById.get(row.id)!
	if (oldRow.productName !== row.productName) details.push({ label: 'Продукция', value: `${oldRow.productName} → ${row.productName}` })
	if (oldRow.producedProductName !== row.producedProductName) {
		details.push({ label: 'Произведённая продукция', value: `${oldRow.producedProductName ?? '—'} → ${row.producedProductName ?? '—'}` })
	}
	if (oldRow.rowNumber !== row.rowNumber) details.push({ label: 'Номер операции', value: `${oldRow.rowNumber} → ${row.rowNumber}` })
	const oldFields = new Map(auditFields(oldRow))
	for (const [label, value] of auditFields(row)) {
		const previous = oldFields.get(label)
		if (previous === value) continue
		const from = auditWeight(previous ?? null)
		const to = auditWeight(value)
		if (from && to) details.push({ label, value: `${from} → ${to}` })
		else if (to) details.push({ label, value: to })
	}
	return details.length ? details : [{ label: 'Изменение', value: 'Данные операции обновлены' }]
}

export function WorkshopDayDetail({
	initialDay,
	products,
	producedProducts,
	role,
	isAdmin,
}: {
	initialDay: WorkshopDayView
	products: ProductOption[]
	producedProducts: ProductOption[]
	role: UserRole
	isAdmin: boolean
}) {
	const router = useRouter()
	const [day, setDay] = useState(initialDay)
	const [formTarget, setFormTarget] = useState<'new' | string | null>(null)
	const [allocationTarget, setAllocationTarget] = useState('')
	const allocationOrigin = useRef<{ rowId: string; top: number; scrollY: number } | null>(null)
	const [deleteTarget, setDeleteTarget] = useState('')
	const [deleteReason, setDeleteReason] = useState('')
	const [cancelReason, setCancelReason] = useState('')
	const [confirmWithoutLotsOpen, setConfirmWithoutLotsOpen] = useState('')
	const [deleteCardDate, setDeleteCardDate] = useState('')
	const [busyAction, setBusyAction] = useState('')
	const [error, setError] = useState('')
	const canEdit = role !== 'VIEWER' && (day.status === 'DRAFT' || isAdmin)
	const canConfirm = role !== 'VIEWER' && (day.status === 'DRAFT' || day.status === 'REVIEW_REQUIRED')
	const canCancel = isAdmin && day.status !== 'CANCELLED'
	const isRevision = day.status === 'CONFIRMED' || day.status === 'REVIEW_REQUIRED'
	const hasPostedWorkshopMovements = day.rows.some((row) => row.allocations.some((allocation) => allocation.movementId))
	const hasLotHistory = day.rows.some((row) => row.allocations.length > 0)
		|| day.audits.some((audit) => audit.action === 'LOT_ALLOCATION_ASSIGNED')
	const canAssignAllocations = (row: DayRow) => Boolean(row.productId) && (
		!row.allocations.some((allocation) => allocation.movementId)
		&& ((day.status === 'DRAFT' && role !== 'VIEWER')
		|| (day.status === 'REVIEW_REQUIRED' && isAdmin)
		|| (day.status === 'CONFIRMED' && isAdmin && !hasPostedWorkshopMovements))
	)
	const canEditRow = (row: DayRow) => canEdit && !row.allocations.some((allocation) => allocation.movementId)

	function applyUpdatedDay(nextDay: WorkshopDayView) {
		setDay(nextDay)
		setFormTarget(null)
		setDeleteTarget('')
		setDeleteReason('')
		setError('')
		router.refresh()
	}

	function toggleAllocations(rowId: string, trigger: HTMLElement) {
		if (allocationTarget === rowId) {
			closeAllocationsAndReturn()
			return
		}
		const visibleAnchor = trigger.closest<HTMLElement>('[data-workshop-row-anchor]')
		allocationOrigin.current = visibleAnchor
			? { rowId, top: visibleAnchor.getBoundingClientRect().top, scrollY: window.scrollY }
			: { rowId, top: 0, scrollY: window.scrollY }
		setAllocationTarget(rowId)
	}

	function closeAllocationsAndReturn() {
		const origin = allocationOrigin.current
		allocationOrigin.current = null
		setAllocationTarget('')
		if (!origin) return
		requestAnimationFrame(() => requestAnimationFrame(() => {
			const anchor = [...document.querySelectorAll<HTMLElement>('[data-workshop-row-anchor]')]
				.find((item) => item.dataset.workshopRowAnchor === origin.rowId && item.getBoundingClientRect().height > 0)
			if (anchor) {
				const movement = anchor.getBoundingClientRect().top - origin.top
				window.scrollTo({ top: Math.max(0, window.scrollY + movement), behavior: 'auto' })
			} else {
				window.scrollTo({ top: origin.scrollY, behavior: 'auto' })
			}
		}))
	}

	function applyAllocationUpdate(nextDay: WorkshopDayView) {
		setDay(nextDay)
		setError('')
		closeAllocationsAndReturn()
	}

	useEffect(() => {
		if (allocationTarget) {
			document.querySelector('.workshop-lot-allocation-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
		}
	}, [allocationTarget])

	async function confirmDay() {
		if (busyAction) return
		setBusyAction('confirm')
		setError('')
		try {
			const response = await fetch(`/api/workshop-days/${day.id}/confirm`, { method: 'POST' })
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error ?? 'Не удалось подтвердить карточку')
				return
			}
			applyUpdatedDay(data.day)
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setBusyAction('')
		}
	}

	async function skipRowLots(rowId: string) {
		if (busyAction || !isAdmin || confirmWithoutLotsOpen !== rowId) return
		setBusyAction(`confirm-without-lots-${rowId}`)
		setError('')
		try {
			const response = await fetch(`/api/workshop-days/${day.id}/rows/${rowId}/skip-lot-allocation`, { method: 'POST' })
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error ?? 'Не удалось сохранить пропуск партий для операции')
				return
			}
			setConfirmWithoutLotsOpen('')
			allocationOrigin.current = null
			setAllocationTarget('')
			applyUpdatedDay(data.day)
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setBusyAction('')
		}
	}

	const canBypassLots = (row: DayRow) => isAdmin
		&& (day.status === 'DRAFT' || day.status === 'REVIEW_REQUIRED')
		&& Boolean(row.productId)
		&& !row.lotAllocationSkipped
		&& !row.allocations.some((allocation) => allocation.movementId)

	async function cancelDay(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (busyAction || !cancelReason.trim()) return
		setBusyAction('cancel')
		setError('')
		try {
			const response = await fetch(`/api/workshop-days/${day.id}/cancel`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ reason: cancelReason }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error ?? 'Не удалось отменить карточку')
				return
			}
			setCancelReason('')
			applyUpdatedDay(data.day)
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setBusyAction('')
		}
	}

	async function deleteCard(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (busyAction || deleteCardDate !== day.date) return
		setBusyAction('delete-card')
		setError('')
		try {
			const response = await fetch(`/api/workshop-days/${day.id}`, {
				method: 'DELETE',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ confirmationDate: deleteCardDate }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error ?? 'Не удалось удалить карточку')
				return
			}
			router.push('/workshop')
			router.refresh()
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setBusyAction('')
		}
	}

	async function deleteRow(rowId: string) {
		if (busyAction || (isRevision && !deleteReason.trim())) return
		setBusyAction(`delete-${rowId}`)
		setError('')
		try {
			const response = await fetch(`/api/workshop-days/${day.id}/rows/${rowId}`, {
				method: 'DELETE',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ reason: deleteReason }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error ?? 'Не удалось удалить строку')
				return
			}
			applyUpdatedDay(data.day)
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setBusyAction('')
		}
	}


	return (
		<>
			<div className="topbar workshop-detail-topbar">
				<div>
					<Link className="workshop-back-link" href="/workshop">← Все даты</Link>
					<h1>{displayDate(day.date)}</h1>
					<div className="subtitle">Создал: {day.createdBy.name}{day.confirmedBy ? ` · Подтвердил: ${day.confirmedBy.name}` : ''}</div>
				</div>
				<div className="workshop-detail-actions">
					<span className={`workshop-status workshop-status-${day.status.toLowerCase()}`}>{statusLabels[day.status]}</span>
					<a className="btn secondary" href={`/api/workshop-days/${day.id}/export`}>Экспорт Excel</a>
					{canEdit && <button className="btn secondary" type="button" disabled={Boolean(busyAction)} onClick={() => setFormTarget('new')}>Добавить операцию</button>}
					{canConfirm && <button className="btn" type="button" disabled={Boolean(busyAction)} onClick={confirmDay}>{busyAction === 'confirm' ? 'Проверяем…' : 'Подтвердить'}</button>}
				</div>
			</div>

			{day.status === 'REVIEW_REQUIRED' && <div className="notice workshop-notice">Карточка изменена после подтверждения. Проверьте строки и подтвердите её повторно.</div>}
			{day.status === 'CANCELLED' && <div className="notice workshop-notice">Карточка отменена. Данные доступны только для просмотра.</div>}
			{error && <p className="workshop-error" role="alert">{error}</p>}

			{formTarget && canEdit && (
				<WorkshopRowForm
					key={formTarget}
					dayId={day.id}
					row={formTarget === 'new' ? null : day.rows.find((row) => row.id === formTarget) ?? null}
					products={products}
					producedProducts={producedProducts}
					reasonRequired={isRevision}
					busy={Boolean(busyAction)}
					onCancel={() => setFormTarget(null)}
					onSaved={applyUpdatedDay}
				/>
			)}

			<section className="panel workshop-table-panel">
				<div className="panel-head">
					<h2 className="panel-title">Операции за день · {day.rows.length}</h2>
				</div>
				{day.rows.length ? (
					<div className="table-wrap workshop-table-wrap">
						<table className="workshop-table">
							<thead><tr>
								<th>Дата</th><th>№</th><th>Наименование</th><th>Грязный вход</th><th>Рикша</th>
								<th>Чистый вход</th><th>Грязный после инъектора</th><th>Чистый после инъектора</th>
								<th>Грязный после массажёра</th><th>Чистый после массажёра</th><th>Прирост инъектора</th>
								<th>Убыль массажёра</th><th>Общий прирост</th>{canEdit && <th>Действия</th>}
							</tr></thead>
							<tbody>
							{day.rows.map((row) => <WorkshopDataRow key={row.id} day={day} row={row} canEdit={canEditRow(row)} isAdmin={isAdmin} producedProducts={producedProducts} onProducedProductSaved={setDay} showAllocationButton={Boolean(row.productId && (row.allocations.length > 0 || canAssignAllocations(row)))} allocationsOpen={allocationTarget === row.id} onToggleAllocations={(trigger) => toggleAllocations(row.id, trigger)} showBypassButton={canBypassLots(row)} bypassConfirmOpen={confirmWithoutLotsOpen === row.id} onBypass={() => setConfirmWithoutLotsOpen(row.id)} onBypassCancel={() => setConfirmWithoutLotsOpen('')} onBypassConfirm={() => skipRowLots(row.id)} editing={formTarget === row.id} deleting={deleteTarget === row.id} busy={Boolean(busyAction)} onEdit={() => { setAllocationTarget(''); setDeleteTarget(''); setFormTarget(formTarget === row.id ? null : row.id) }} onDeleteStart={() => { setAllocationTarget(''); setFormTarget(null); setDeleteTarget(deleteTarget === row.id ? '' : row.id); setDeleteReason('') }} onDelete={() => deleteRow(row.id)} deleteReason={deleteReason} setDeleteReason={setDeleteReason} deleteRequiresReason={isRevision} />)}
								{day.totals.map((total) => <WorkshopTotalRow key={`total-${total.productId}`} total={total} showActions={canEdit} />)}
								<tr className="workshop-grand-total">
									<td colSpan={5}>Всего по всем продуктам · без общего процента</td>
									<td>{displayWeight(day.overallTotals.inputNet)}</td><td>—</td><td>—</td><td>—</td><td>{displayWeight(day.overallTotals.massageNet)}</td>
									<td>—</td><td>—</td><td>—</td>{canEdit && <td />}
								</tr>
							</tbody>
						</table>
					</div>
				) : <p className="workshop-empty">В карточке пока нет операций.</p>}
					{day.rows.length > 0 && <div className="workshop-mobile-operations">
						{day.rows.map((row) => <article className="workshop-operation-card" data-workshop-row-anchor={row.id} key={`mobile-${row.id}`}>
							<div className="workshop-operation-card-head"><strong>Операция №{row.rowNumber}</strong><span>{row.productName}</span>{row.lotAllocationSkipped && <span className="workshop-row-lots-skipped">Партии не распределялись</span>}<ProducedProductEditor instanceKey="mobile" dayId={day.id} row={row} canEdit={isAdmin && day.status === 'CONFIRMED'} products={producedProducts} onSaved={setDay} /></div>
							<dl className="workshop-operation-values">
								<WorkshopMetric label="Грязный вход" value={row.inputGross} />
								<WorkshopMetric label="Рикша" value={row.tareWeight} />
								<WorkshopMetric label="Чистый вход" value={row.calculated.inputNet} />
								{!isTongueProductName(row.productName) && <>
									<WorkshopMetric label="Грязный вес после инъектора" value={row.injectorGross} />
									<WorkshopMetric label="Чистый вес после инъектора" value={row.calculated.injectorNet} />
								</>}
								<WorkshopMetric label="Грязный вес после массажёра" value={row.massageGross} />
								<WorkshopMetric label="Чистый вес после массажёра" value={row.calculated.massageNet} />
								<WorkshopMetric label="Прирост после инъектора" value={row.calculated.injectorGrowthPercent} suffix="%" />
								<WorkshopMetric label="Убыль после массажёра" value={row.calculated.massageLossPercent} suffix="%" />
								<WorkshopMetric label="Общий прирост" value={row.calculated.totalGrowthPercent} suffix="%" />
							</dl>
							{(canEditRow(row) || (row.productId && (row.allocations.length > 0 || canAssignAllocations(row))) || canBypassLots(row)) && <div className="workshop-mobile-row-actions">
								{row.productId && (row.allocations.length > 0 || canAssignAllocations(row)) && <button className="btn secondary" type="button" disabled={Boolean(busyAction)} onClick={(event) => toggleAllocations(row.id, event.currentTarget)}>{allocationTarget === row.id ? 'Скрыть партии' : 'Партии'}</button>}
				{canBypassLots(row) && <button className="btn danger" type="button" disabled={Boolean(busyAction)} onClick={() => setConfirmWithoutLotsOpen(row.id)}>Пропустить партии</button>}
				{canEditRow(row) && <>
									<button className="btn secondary" type="button" disabled={Boolean(busyAction)} onClick={() => { setAllocationTarget(''); setDeleteTarget(''); setFormTarget(formTarget === row.id ? null : row.id) }}>{formTarget === row.id ? 'Закрыть' : 'Изменить'}</button>
									<button className="btn secondary" type="button" disabled={Boolean(busyAction)} onClick={() => { setAllocationTarget(''); setFormTarget(null); setDeleteTarget(deleteTarget === row.id ? '' : row.id); setDeleteReason('') }}>{deleteTarget === row.id ? 'Скрыть' : 'Удалить'}</button>
				</>}
							</div>}
							{confirmWithoutLotsOpen === row.id && canBypassLots(row) && <div className="workshop-row-bypass-confirm" role="group" aria-label={`Подтверждение операции ${row.rowNumber} без партий`}>
								<p>Сохранить пропуск партий только для операции №{row.rowNumber}? Карточка пока не подтвердится. Отметьте остальные строки, если нужно, затем нажмите общую кнопку подтверждения. Ранее проведённые списания не изменятся.</p>
								<button className="btn danger" type="button" disabled={Boolean(busyAction)} onClick={() => skipRowLots(row.id)}>Сохранить пропуск</button>
								<button className="btn secondary" type="button" disabled={Boolean(busyAction)} onClick={() => setConfirmWithoutLotsOpen('')}>Назад</button>
							</div>}
							{deleteTarget === row.id && canEditRow(row) && <div className="workshop-mobile-delete-confirm">
								{isRevision && <div className="field"><label htmlFor={`mobile-delete-reason-${row.id}`}>Причина изменения</label><input id={`mobile-delete-reason-${row.id}`} value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} maxLength={1000} required /></div>}
								<button className="btn danger" type="button" disabled={Boolean(busyAction) || (isRevision && !deleteReason.trim())} onClick={() => deleteRow(row.id)}>Подтвердить удаление строки</button>
							</div>}
						</article>)}
					</div>}
					{day.rows.length > 0 && <div className="workshop-mobile-totals">
						{day.totals.map((total) => <article className="workshop-mobile-total-card" key={`mobile-total-${total.productId}`}>
							<strong>Итого: {total.productName}</strong>
							<dl className="workshop-operation-values">
										<WorkshopMetric label="Грязный вход" value={total.inputGross} />
										<WorkshopMetric label="Рикша" value={total.tareWeight} />
								<WorkshopMetric label="Чистый вход" value={total.inputNet} />
									{total.injectorGross !== null && <WorkshopMetric label="Грязный вес после инъектора" value={total.injectorGross} />}
								{total.injectorNet !== null && <WorkshopMetric label="Чистый вес после инъектора" value={total.injectorNet} />}
									{total.massageGross !== null && <WorkshopMetric label="Грязный вес после массажёра" value={total.massageGross} />}
								<WorkshopMetric label="Чистый вес после массажёра" value={total.massageNet} />
								{total.injectorGrowthPercent !== null && <WorkshopMetric label="Прирост после инъектора" value={total.injectorGrowthPercent} suffix="%" />}
								{total.massageLossPercent !== null && <WorkshopMetric label="Убыль после массажёра" value={total.massageLossPercent} suffix="%" />}
								<WorkshopMetric label="Общий прирост" value={total.totalGrowthPercent} suffix="%" />
							</dl>
						</article>)}
						<article className="workshop-mobile-total-card workshop-mobile-grand-total"><strong>Всего по всем продуктам</strong><dl className="workshop-operation-values"><WorkshopMetric label="Чистый вход" value={day.overallTotals.inputNet} /><WorkshopMetric label="Выход массажёра" value={day.overallTotals.massageNet} /></dl><span>Общий процент по разным продуктам не рассчитывается</span></article>
					</div>}
			</section>

			{allocationTarget && day.rows.find((row) => row.id === allocationTarget) && <WorkshopLotAllocationEditor
				key={allocationTarget}
				dayId={day.id}
				row={day.rows.find((row) => row.id === allocationTarget)!}
				status={day.status}
				onSaved={applyAllocationUpdate}
				onClose={closeAllocationsAndReturn}
			/>}

			{canCancel && (
				<details className="workshop-cancel-section">
					<summary>Отменить карточку</summary>
					<form onSubmit={cancelDay}>
						<div className="field"><label htmlFor="workshop-cancel-reason">Причина отмены</label><textarea id="workshop-cancel-reason" maxLength={1000} rows={2} value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} required /></div>
						<button className="btn danger" type="submit" disabled={Boolean(busyAction) || !cancelReason.trim()}>{busyAction === 'cancel' ? 'Отменяем…' : 'Отменить карточку'}</button>
					</form>
				</details>
			)}

			{isAdmin && hasLotHistory && <p className="notice workshop-notice">Карточку нельзя удалить, потому что в ней есть история назначения партий сырья.</p>}
			{isAdmin && !hasLotHistory && (
				<details className="workshop-delete-card-section">
					<summary>Удалить карточку</summary>
					<p>Карточка, все её операции и история изменений будут удалены без возможности восстановления.</p>
					<form onSubmit={deleteCard}>
						<div className="field"><label htmlFor="workshop-delete-card-date">Для подтверждения введите дату карточки: {day.date}</label><input id="workshop-delete-card-date" type="date" value={deleteCardDate} onChange={(event) => setDeleteCardDate(event.target.value)} required /></div>
						<button className="btn danger" type="submit" disabled={Boolean(busyAction) || deleteCardDate !== day.date}>{busyAction === 'delete-card' ? 'Удаляем…' : 'Удалить карточку и историю'}</button>
					</form>
				</details>
			)}

			{day.audits.length > 0 && (
				<section className="panel workshop-audit-panel">
					<div className="panel-head"><h2 className="panel-title">История изменений</h2></div>
					<div className="workshop-audit-list">
						{day.audits.map((audit) => (
							<details className="workshop-audit-item" key={audit.id}>
									<summary><strong>{auditLabel(audit)}</strong><span>{audit.author.name} · {new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Minsk' }).format(new Date(audit.createdAt))}</span></summary>
									{audit.reason && <p className="workshop-audit-reason">Причина: {audit.reason}</p>}
									<dl className="workshop-audit-description">
										{auditDescription(audit).map((item, index) => <div key={`${item.label}-${index}`}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
									</dl>
							</details>
						))}
					</div>
				</section>
			)}

		</>
	)
}

function WorkshopDataRow({
	day, row, canEdit, isAdmin, producedProducts, onProducedProductSaved, showAllocationButton, allocationsOpen, onToggleAllocations, showBypassButton, bypassConfirmOpen, onBypass, onBypassCancel, onBypassConfirm, editing, deleting, busy, onEdit, onDeleteStart, onDelete, deleteReason,
	setDeleteReason, deleteRequiresReason,
}: {
	day: WorkshopDayView
	row: DayRow
	canEdit: boolean
	isAdmin: boolean
	producedProducts: ProductOption[]
	onProducedProductSaved: (day: WorkshopDayView) => void
	showAllocationButton: boolean
	allocationsOpen: boolean
	onToggleAllocations: (trigger: HTMLElement) => void
	showBypassButton: boolean
	bypassConfirmOpen: boolean
	onBypass: () => void
	onBypassCancel: () => void
	onBypassConfirm: () => void
	editing: boolean
	deleting: boolean
	busy: boolean
	onEdit: () => void
	onDeleteStart: () => void
	onDelete: () => void
	deleteReason: string
	setDeleteReason: (value: string) => void
	deleteRequiresReason: boolean
}) {
	return (
		<>
		<tr data-workshop-row-anchor={row.id}>
			<td>{displayDate(day.date)}</td><td>{row.rowNumber}</td><td><strong>{row.productName}</strong>{row.lotAllocationSkipped && <span className="workshop-row-lots-skipped">Партии не распределялись</span>}<ProducedProductEditor instanceKey="table" dayId={day.id} row={row} canEdit={isAdmin && day.status === 'CONFIRMED'} products={producedProducts} onSaved={onProducedProductSaved} />{showAllocationButton && <button className="workshop-row-lots-button" type="button" aria-expanded={allocationsOpen} onClick={(event) => onToggleAllocations(event.currentTarget)}>{allocationsOpen ? 'Скрыть партии' : 'Партии'}</button>}{showBypassButton && <button className="btn danger workshop-row-bypass-button" type="button" disabled={busy} onClick={onBypass}>Пропустить партии</button>}{bypassConfirmOpen && <div className="workshop-row-bypass-confirm" role="group" aria-label={`Пропуск партий для операции ${row.rowNumber}`}><p>Сохранить пропуск партий только для операции №{row.rowNumber}? Карточка пока не подтвердится. Отметьте остальные строки, если нужно, затем нажмите общую кнопку подтверждения. Ранее проведённые списания не изменятся.</p><button className="btn danger" type="button" disabled={busy} onClick={onBypassConfirm}>Сохранить пропуск</button><button className="btn secondary" type="button" disabled={busy} onClick={onBypassCancel}>Назад</button></div>}</td>
			<td>{displayWeight(row.inputGross)}</td>
			<td>{displayWeight(row.tareWeight)}</td>
			<td>{displayWeight(row.calculated.inputNet)}</td>
			<td>{isTongueProductName(row.productName) ? '—' : displayWeight(row.injectorGross)}</td>
			<td>{isTongueProductName(row.productName) ? '—' : displayWeight(row.calculated.injectorNet)}</td>
			<td>{displayWeight(row.massageGross)}</td>
			<td>{displayWeight(row.calculated.massageNet)}</td>
			<td>{row.calculated.injectorGrowthPercent === null ? '—' : `${row.calculated.injectorGrowthPercent}%`}</td>
			<td>{row.calculated.massageLossPercent === null ? '—' : `${row.calculated.massageLossPercent}%`}</td>
			<td>{row.calculated.totalGrowthPercent === null ? '—' : `${row.calculated.totalGrowthPercent}%`}</td>
			{canEdit && <td className="workshop-row-actions">
				<button className="btn secondary" type="button" disabled={busy} onClick={onEdit}>{editing ? 'Закрыть' : 'Изменить'}</button>
				<button className="btn secondary" type="button" disabled={busy} onClick={onDeleteStart}>{deleting ? 'Скрыть' : 'Удалить'}</button>
			</td>}
		</tr>
		{deleting && canEdit && <tr><td colSpan={14} className="workshop-delete-confirm">
				{deleteRequiresReason && <div className="field"><label htmlFor={`delete-reason-${row.id}`}>Причина изменения</label><input id={`delete-reason-${row.id}`} value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} maxLength={1000} required /></div>}
				<button className="btn danger" type="button" disabled={busy || (deleteRequiresReason && !deleteReason.trim())} onClick={onDelete}>Подтвердить удаление строки</button>
			</td></tr>}
		</>
	)
}

function ProducedProductEditor({
	instanceKey,
	dayId,
	row,
	canEdit,
	products,
	onSaved,
}: {
	instanceKey: string
	dayId: string
	row: DayRow
	canEdit: boolean
	products: ProductOption[]
	onSaved: (day: WorkshopDayView) => void
}) {
	const [editing, setEditing] = useState(false)
	const [selectedProductId, setSelectedProductId] = useState(row.producedProductId ?? '')
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState('')

	async function save() {
		if (saving || !selectedProductId) return
		setSaving(true)
		setError('')
		try {
			const response = await fetch(`/api/workshop-days/${dayId}/rows/${row.id}/produced-product`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ producedProductId: selectedProductId }),
			})
			const result = await response.json().catch(() => null)
			if (!response.ok) {
				setError(result?.error ?? 'Не удалось сохранить произведённую продукцию')
				return
			}
			onSaved(result.day)
			setEditing(false)
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setSaving(false)
		}
	}

	if (!editing || !canEdit) {
		return <div className="workshop-produced-product-control">
			<span>Произведено: {row.producedProductName ?? 'не указано'}</span>
			{canEdit && <button className="btn secondary workshop-produced-edit-button" type="button" onClick={() => {
				setSelectedProductId(row.producedProductId ?? '')
				setError('')
				setEditing(true)
			}}>{row.producedProductId ? 'Изменить' : 'Указать'}</button>}
		</div>
	}

	return <div className="workshop-produced-product-editor">
		<label className="field" htmlFor={`produced-product-${instanceKey}-${row.id}`}>
			<span>Произведённая продукция</span>
			<select id={`produced-product-${instanceKey}-${row.id}`} value={selectedProductId} onChange={(event) => { setSelectedProductId(event.target.value); setError('') }} required>
				<option value="">Выберите продукцию</option>
				{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
			</select>
		</label>
		<div className="workshop-produced-product-actions">
			<button className="btn" type="button" disabled={saving || !selectedProductId} onClick={save}>{saving ? 'Сохраняем…' : 'Сохранить'}</button>
			<button className="btn secondary" type="button" disabled={saving} onClick={() => { setEditing(false); setError('') }}>Отмена</button>
		</div>
		{error && <p className="workshop-error" role="alert">{error}</p>}
	</div>
}

function WorkshopTotalRow({ total, showActions }: { total: WorkshopDayView['totals'][number]; showActions: boolean }) {
	return (
		<tr className="workshop-product-total">
			<td colSpan={3}>Итого: {total.productName}</td>
			<td>{displayWeight(total.inputGross)}</td>
			<td>{displayWeight(total.tareWeight)}</td>
			<td>{displayWeight(total.inputNet)}</td>
			<td>{displayWeight(total.injectorGross)}</td>
			<td>{displayWeight(total.injectorNet)}</td>
			<td>{displayWeight(total.massageGross)}</td>
			<td>{displayWeight(total.massageNet)}</td>
			<td>{total.injectorGrowthPercent === null ? '—' : `${total.injectorGrowthPercent}%`}</td>
			<td>{total.massageLossPercent === null ? '—' : `${total.massageLossPercent}%`}</td>
			<td>{total.totalGrowthPercent === null ? '—' : `${total.totalGrowthPercent}%`}</td>{showActions && <td />}
		</tr>
	)
}

function WorkshopMetric({ label, value, suffix = ' кг' }: { label: string; value: string | null; suffix?: string }) {
	return <div><dt>{label}</dt><dd>{value === null ? '—' : `${displayWeight(value)}${suffix}`}</dd></div>
}

function WorkshopRowForm({
	dayId, row, products, producedProducts, reasonRequired, busy, onCancel, onSaved,
}: {
	dayId: string
	row: DayRow | null
	products: ProductOption[]
	producedProducts: ProductOption[]
	reasonRequired: boolean
	busy: boolean
	onCancel: () => void
	onSaved: (day: WorkshopDayView) => void
}) {
	const [productId, setProductId] = useState(row ? row.productId ?? '' : products.find((item) => item.isActive)?.id ?? '')
	const [producedProductId, setProducedProductId] = useState(row?.producedProductId ?? producedProducts.find((item) => item.isActive)?.id ?? '')
	const [inputGross, setInputGross] = useState(row?.inputGross ?? '')
	const [tareWeight, setTareWeight] = useState(row?.tareWeight ?? '')
	const [injectorGross, setInjectorGross] = useState(row?.injectorGross ?? '')
	const [massageGross, setMassageGross] = useState(row?.massageGross ?? '')
	const [reason, setReason] = useState('')
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState('')
	const [clientRequestId] = useState(createClientRequestId)
	const selectedProduct = products.find((item) => item.id === productId)
	const isTongue = selectedProduct ? isTongueProductName(selectedProduct.name) : false
	const editingSameProduct = Boolean(row && row.productId === productId)
	const cleanPreview = (gross: string, tare: string, legacyValue: string | null | undefined) => {
		if (gross !== '' || tare !== '') return gross !== '' && tare !== '' ? deriveWorkshopCleanWeight(gross, tare) ?? '' : ''
		return editingSameProduct ? legacyValue ?? '' : ''
	}
	const inputNet = cleanPreview(inputGross, tareWeight, row?.calculated.inputNet)
	const injectorNet = cleanPreview(injectorGross, tareWeight, row?.calculated.injectorNet)
	const massageNet = cleanPreview(massageGross, tareWeight, row?.calculated.massageNet)

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (saving || !selectedProduct || (reasonRequired && !reason.trim())) return
		setSaving(true)
		setError('')
		const payload = {
			productId,
			producedProductId,
			...(!row ? { clientRequestId } : {}),
			inputGross,
			tareWeight,
				...(!isTongue ? { injectorGross } : {}),
			massageGross,
			...(reason.trim() ? { reason: reason.trim() } : {}),
		}
		try {
			const response = await fetch(row ? `/api/workshop-days/${dayId}/rows/${row.id}` : `/api/workshop-days/${dayId}/rows`, {
				method: row ? 'PATCH' : 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error ?? 'Не удалось сохранить операцию')
				return
			}
			onSaved(data.day)
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setSaving(false)
		}
	}

	return (
		<form className="form-card workshop-row-form" onSubmit={submit}>
			<div className="workshop-row-form-head"><h2>{row ? `Операция №${row.rowNumber}` : 'Новая операция'}</h2><button className="btn secondary" type="button" onClick={onCancel}>Закрыть</button></div>
			<div className="form-grid workshop-form-grid">
				<div className="field full"><label htmlFor="workshop-row-product">Сырьё</label>{row && !row.productId && <p className="field-hint">Старая запись «{row.productName}» не связана с главным справочником. Выберите товар явно, чтобы связать строку.</p>}<select id="workshop-row-product" value={productId} onChange={(event) => { setProductId(event.target.value); setInputGross(''); setTareWeight(''); setInjectorGross(''); setMassageGross('') }} required>
						<option value="">Выберите продукцию</option>{products.filter((item) => item.isActive || item.id === row?.productId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
				</select></div>
				<div className="field full"><label htmlFor="workshop-row-produced-product">Произведённая продукция</label><select id="workshop-row-produced-product" value={producedProductId} onChange={(event) => setProducedProductId(event.target.value)} required><option value="">Выберите готовую продукцию</option>{producedProducts.filter((item) => item.isActive || item.id === row?.producedProductId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
					{selectedProduct && <>
					<WorkshopNumberField id="workshop-input-gross" label="Грязный вход, кг" value={inputGross} optional onChange={setInputGross} />
					<WorkshopNumberField id="workshop-tare" label="Рикша, кг" value={tareWeight} optional onChange={setTareWeight} />
					<WorkshopNumberField id="workshop-input-net" label="Чистый вход, кг" value={inputNet} readOnly />
					{!isTongue && <>
						<WorkshopNumberField id="workshop-injector-gross" label="Грязный вес после инъектора, кг" value={injectorGross} optional onChange={setInjectorGross} />
						<WorkshopNumberField id="workshop-injector-net" label="Чистый вес после инъектора, кг" value={injectorNet} optional readOnly />
					</>}
					<WorkshopNumberField id="workshop-massage-gross" label="Грязный вес после массажёра, кг" value={massageGross} optional onChange={setMassageGross} />
					<WorkshopNumberField id="workshop-massage-net" label="Чистый вес после массажёра, кг" value={massageNet} optional readOnly />
				</>}
				{reasonRequired && <div className="field full"><label htmlFor="workshop-revision-reason">Причина изменения подтверждённой карточки</label><textarea id="workshop-revision-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} rows={2} required /></div>}
			</div>
			{error && <p className="workshop-error" role="alert">{error}</p>}
			<div className="form-actions"><button className="btn" type="submit" disabled={saving || busy || !selectedProduct || (reasonRequired && !reason.trim())}>{saving ? 'Сохраняем…' : 'Сохранить операцию'}</button><button className="btn secondary" type="button" onClick={onCancel}>Отмена</button></div>
		</form>
	)
}

function WorkshopNumberField({ id, label, value, onChange, optional = false, readOnly = false }: { id: string; label: string; value: string; onChange?: (value: string) => void; optional?: boolean; readOnly?: boolean }) {
	return <div className="field"><label htmlFor={id}>{label}</label><input id={id} type="number" inputMode="decimal" min="0" step="0.001" value={value} onChange={(event) => onChange?.(event.target.value)} readOnly={readOnly} required={!optional && !readOnly} /></div>
}
