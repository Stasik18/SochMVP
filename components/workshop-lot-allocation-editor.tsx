'use client'

import { useEffect, useMemo, useState } from 'react'

type AllocationSource = {
	id: string
	kind: 'LOT' | 'UNALLOCATED'
	label: string
	receivedAt: string | null
	availableQuantity: string
}

type SavedAllocation = { kind: 'LOT' | 'UNALLOCATED'; sourceId: string | null; quantity: string }
type WorkshopRowAllocations = { id: string; rowNumber: number; productId: string | null; inputNet: string; allocations: Array<{
	id: string
	inventoryLotId: string | null
	unallocatedStockId: string | null
	lotNumber: string | null
	receivedAt: string | null
	quantity: string
	movementId: string | null
}> }

function parseMilli(value: string) {
	if (!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(value.trim())) return null
	const [whole, fraction = ''] = value.trim().split('.')
	return Number(whole) * 1000 + Number(fraction.padEnd(3, '0'))
}

function formatMilli(value: number) {
	const whole = Math.trunc(value / 1000)
	const fraction = (value % 1000).toString().padStart(3, '0').replace(/0+$/, '')
	return fraction ? `${whole}.${fraction}` : whole.toString()
}

function displayDate(value: string | null) {
	if (!value) return null
	return new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Minsk', dateStyle: 'short' }).format(new Date(value))
}

export function WorkshopLotAllocationEditor({
	dayId,
	row,
	status,
	onSaved,
	onClose,
}: {
	dayId: string
	row: WorkshopRowAllocations
	status: string
	onSaved: (day: import('@/lib/workshop-operations').WorkshopDayView) => void
	onClose: () => void
}) {
	const [sources, setSources] = useState<AllocationSource[]>([])
	const [amounts, setAmounts] = useState<Record<string, string>>({})
	const [canEdit, setCanEdit] = useState(false)
	const [reason, setReason] = useState('')
	const [loading, setLoading] = useState(true)
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState('')
	const persisted = new Map<string, SavedAllocation>(row.allocations.map((allocation) => {
		const kind = allocation.inventoryLotId ? 'LOT' : 'UNALLOCATED'
		return [`${kind}:${allocation.inventoryLotId ?? allocation.unallocatedStockId}`, {
			kind,
			sourceId: allocation.inventoryLotId ?? allocation.unallocatedStockId,
			quantity: allocation.quantity,
		}]
	}))

	useEffect(() => {
		let alive = true
		setLoading(true)
		setError('')
		fetch(`/api/workshop-days/${dayId}/rows/${row.id}/allocations`)
			.then(async (response) => {
				const data = await response.json().catch(() => null)
				if (!response.ok) throw new Error(data?.error ?? 'Не удалось загрузить партии')
				if (!alive) return
				setSources(data.sources ?? [])
				setCanEdit(Boolean(data.canEdit))
				const next: Record<string, string> = {}
				for (const allocation of (data.allocations ?? []) as SavedAllocation[]) {
					if (allocation.sourceId) next[`${allocation.kind}:${allocation.sourceId}`] = allocation.quantity
				}
				setAmounts(next)
			})
			.catch((cause: unknown) => { if (alive) setError(cause instanceof Error ? cause.message : 'Не удалось загрузить партии') })
			.finally(() => { if (alive) setLoading(false) })
		return () => { alive = false }
	}, [dayId, row.id])

	const inputNet = parseMilli(row.inputNet)
	const allocationTotal = useMemo(() => Object.values(amounts).reduce((sum, value) => sum + (parseMilli(value) ?? 0), 0), [amounts])
	const invalidAmount = Object.values(amounts).some((value) => value !== '' && parseMilli(value) === null)
	const remainder = inputNet === null ? null : inputNet > allocationTotal ? inputNet - allocationTotal : 0
	const complete = inputNet !== null && allocationTotal === inputNet

	async function save() {
		if (saving || !canEdit || invalidAmount || (status !== 'DRAFT' && !reason.trim())) return
		setSaving(true)
		setError('')
		try {
			const allocations = sources.flatMap((source) => {
				const value = amounts[`${source.kind}:${source.id}`]?.trim() ?? ''
				return value && parseMilli(value) !== 0 ? [{ kind: source.kind, sourceId: source.id, quantity: value }] : []
			})
			const response = await fetch(`/api/workshop-days/${dayId}/rows/${row.id}/allocations`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ allocations, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) throw new Error(data?.error ?? 'Не удалось сохранить распределение')
			setSources(data.sources ?? sources)
			setReason('')
			onSaved(data.day)
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : 'Не удалось сохранить распределение')
		} finally {
			setSaving(false)
		}
	}

	return <section className="panel workshop-lot-allocation-panel" aria-labelledby="workshop-lot-allocation-title">
		<div className="panel-head">
			<div><h2 className="panel-title" id="workshop-lot-allocation-title">Партии · операция №{row.rowNumber}</h2><p className="panel-sub">Чистый вход: {row.inputNet} кг</p></div>
			<button className="btn secondary" type="button" onClick={onClose}>Закрыть</button>
		</div>
		{loading ? <p className="workshop-empty">Загружаем доступные источники…</p> : sources.length ? <div className="workshop-allocation-list">
			{sources.map((source) => {
				const key = `${source.kind}:${source.id}`
				const saved = persisted.get(key)
				return <div className="workshop-allocation-source" key={key}>
					<div className="workshop-allocation-source-info">
						<strong>{source.label}</strong>
						{source.receivedAt && <span>Поступление: {displayDate(source.receivedAt)}</span>}
						<span>Доступно: {source.availableQuantity} кг{saved ? ` · назначено: ${saved.quantity} кг` : ''}</span>
					</div>
					<label className="field workshop-allocation-quantity">
						<span>Распределить, кг</span>
						<input
							type="text"
							inputMode="decimal"
							value={amounts[key] ?? ''}
							placeholder="0"
							readOnly={!canEdit}
							onChange={(event) => setAmounts((current) => ({ ...current, [key]: event.target.value }))}
							aria-label={`${source.label}: распределить килограммы`}
						/>
					</label>
				</div>
			})}
		</div> : <p className="workshop-empty">Нет партий или нераспределённого остатка, доступных для назначения.</p>}
		<div className="workshop-allocation-summary" aria-live="polite">
			<span>Назначено: {formatMilli(allocationTotal)} кг</span>
			<span>Не распределено: {remainder === null ? '—' : `${formatMilli(remainder)} кг`}</span>
			<strong className={complete ? 'workshop-allocation-complete' : 'workshop-allocation-incomplete'}>{complete ? 'Вход распределён полностью' : 'Распределение неполное'}</strong>
		</div>
		{canEdit && status !== 'DRAFT' && <div className="field workshop-allocation-reason"><label htmlFor="workshop-allocation-reason">Причина изменения назначения</label><textarea id="workshop-allocation-reason" rows={2} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} required /></div>}
		{error && <p className="workshop-error" role="alert">{error}</p>}
		{canEdit && <div className="form-actions"><button className="btn" type="button" onClick={save} disabled={saving || loading || invalidAmount || (status !== 'DRAFT' && !reason.trim())}>{saving ? 'Сохраняем…' : 'Сохранить распределение'}</button></div>}
	</section>
}
