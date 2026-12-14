'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { WorkshopExcelImport } from '@/components/workshop-excel-import'

export function WorkshopDayCreateForm({ today }: { today: string }) {
	const router = useRouter()
	const [date, setDate] = useState(today)
	const [mode, setMode] = useState<'new' | 'import'>('new')
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (busy) return
		setBusy(true)
		setError('')
		try {
			const response = await fetch('/api/workshop-days', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ date }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error ?? 'Не удалось создать карточку')
				return
			}
			router.push(`/workshop/${data.day.id}`)
			router.refresh()
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setBusy(false)
		}
	}

	return (
		<section className="workshop-card-creation">
			<div className="workshop-import-mode" role="group" aria-label="Способ создания карточки">
				<button className={`btn ${mode === 'new' ? '' : 'secondary'}`} type="button" aria-pressed={mode === 'new'} onClick={() => setMode('new')}>Пустая карточка</button>
				<button className={`btn ${mode === 'import' ? '' : 'secondary'}`} type="button" aria-pressed={mode === 'import'} onClick={() => setMode('import')}>Импорт из Excel</button>
			</div>
			{mode === 'new' ? <form className="workshop-create-form" onSubmit={submit}>
				<div className="field">
					<label htmlFor="workshop-date">Дата карточки</label>
					<input id="workshop-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
				</div>
				<button className="btn" type="submit" disabled={busy || !date}>
					{busy ? 'Создаём…' : 'Создать карточку'}
				</button>
				{error && <p className="workshop-error" role="alert">{error}</p>}
			</form> : <WorkshopExcelImport />}
		</section>
	)
}
