'use client'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import type { Unit } from '@prisma/client'
import { formatQuantity, unitLabels } from '@/lib/format'

export function MovementCancellationAction({
	movementId,
	productName,
	quantity,
	unit,
	surface,
}: {
	movementId: string
	productName: string
	quantity: number
	unit: Unit
	surface: 'table' | 'card'
}) {
	const router = useRouter()
	const idPrefix = useId()
	const reasonRef = useRef<HTMLTextAreaElement>(null)
	const inFlight = useRef(false)
	const [open, setOpen] = useState(false)
	const [reason, setReason] = useState('')
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')
	const [success, setSuccess] = useState('')

	useEffect(() => {
		if (!open) return
		const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
		const previousOverflow = document.body.style.overflow
		document.body.style.overflow = 'hidden'
		reasonRef.current?.focus()
		function onKeyDown(event: KeyboardEvent) {
			if (event.key === 'Escape' && !inFlight.current) setOpen(false)
		}
		window.addEventListener('keydown', onKeyDown)
		return () => {
			window.removeEventListener('keydown', onKeyDown)
			document.body.style.overflow = previousOverflow
			previouslyFocused?.focus()
		}
	}, [open])

	function openDialog() {
		setReason('')
		setError('')
		setSuccess('')
		setOpen(true)
	}

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (inFlight.current) return
		inFlight.current = true
		setBusy(true)
		setError('')
		try {
			const response = await fetch(`/api/movements/${movementId}/cancel`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ reason: reason.trim() }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error || 'Не удалось отменить движение')
				return
			}
			setOpen(false)
			setSuccess('Движение отменено')
			router.refresh()
		} catch {
			setError('Не удалось связаться с сервером. Проверьте историю перед повтором.')
		} finally {
			inFlight.current = false
			setBusy(false)
		}
	}

	const reasonId = `${idPrefix}-reason`

	return (
		<div className={`movement-cancellation-action ${surface === 'card' ? 'card-surface' : 'table-surface'}`}>
			{success && <span className="history-cancellation-success" role="status">{success}</span>}
			<button className="history-comment-action secondary" type="button" onClick={openDialog}>Отменить</button>
			{open && (
				<div
					className="history-cancellation-backdrop"
					role="presentation"
					onMouseDown={(event) => {
						if (event.target === event.currentTarget && !inFlight.current) setOpen(false)
					}}
				>
					<section className="history-cancellation-dialog" role="dialog" aria-modal="true" aria-labelledby={`${idPrefix}-title`}>
						<div className="history-cancellation-dialog-head">
							<div>
								<h2 id={`${idPrefix}-title`}>Отменить движение</h2>
								<p>{productName} · {formatQuantity(quantity)} {unitLabels[unit]}</p>
							</div>
							<button className="history-cancellation-close" type="button" aria-label="Закрыть" disabled={busy} onClick={() => setOpen(false)}>×</button>
						</div>
						<form onSubmit={submit}>
							<div className="field">
								<label htmlFor={reasonId}>Причина отмены <span aria-hidden="true">*</span></label>
								<textarea ref={reasonRef} id={reasonId} maxLength={1000} rows={4} value={reason} onChange={(event) => setReason(event.target.value)} required disabled={busy} />
							</div>
							{error && <p className="history-comment-error" role="alert">{error}</p>}
							<div className="history-cancellation-controls">
								<button className="btn" type="submit" disabled={busy || !reason.trim()}>
									{busy ? 'Сохранение…' : 'Подтвердить отмену'}
								</button>
								<button className="btn secondary" type="button" disabled={busy} onClick={() => setOpen(false)}>Закрыть</button>
							</div>
						</form>
					</section>
				</div>
			)}
		</div>
	)
}
