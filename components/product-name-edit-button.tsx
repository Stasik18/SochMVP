'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Pencil, X, Check } from 'lucide-react'

export function ProductNameEditButton({ productId, productName }: { productId: string; productName: string }) {
	const router = useRouter()
	const [editing, setEditing] = useState(false)
	const [name, setName] = useState(productName)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')

	async function save(event: FormEvent) {
		event.preventDefault()
		if (busy || !name.trim()) return
		setBusy(true)
		setError('')
		try {
			const response = await fetch(`/api/products/${productId}`, {
				method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim() }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) { setError(data?.error ?? 'Не удалось переименовать товар'); return }
			setEditing(false)
			router.refresh()
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setBusy(false)
		}
	}

	if (!editing) return <button className="btn secondary" type="button" title="Переименовать товар" aria-label={`Переименовать ${productName}`} onClick={() => { setName(productName); setError(''); setEditing(true) }}><Pencil size={15} /></button>
	return <form className="product-name-editor" onSubmit={save}>
		<input aria-label={`Новое название товара ${productName}`} value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required />
		<button className="btn" type="submit" disabled={busy || !name.trim()} title="Сохранить" aria-label="Сохранить название">{busy ? '…' : <Check size={15} />}</button>
		<button className="btn secondary" type="button" disabled={busy} title="Отмена" aria-label="Отменить переименование" onClick={() => { setEditing(false); setError('') }}><X size={15} /></button>
		{error && <span className="product-delete-error" role="alert">{error}</span>}
	</form>
}
