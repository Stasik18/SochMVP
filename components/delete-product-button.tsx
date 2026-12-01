'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'

export function DeleteProductButton({ productId, productName }: { productId: string; productName: string }) {
	const router = useRouter()
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')

	async function removeProduct() {
		if (!window.confirm(`Удалить товар «${productName}» из остатков? История операций сохранится.`)) return
		setBusy(true)
		setError('')
		try {
			const response = await fetch(`/api/products/${productId}`, { method: 'DELETE' })
			const data = await response.json()
			if (!response.ok) {
				setError(data.error || 'Не удалось удалить товар')
				setBusy(false)
				return
			}
			router.refresh()
		} catch {
			setError('Не удалось удалить товар')
			setBusy(false)
		}
	}

	return (
		<div className="product-delete">
			<button className="btn danger" type="button" onClick={removeProduct} disabled={busy} aria-label={`Удалить ${productName}`} title="Удалить товар">
				<Trash2 size={15} />
			</button>
			{error && <span className="product-delete-error" role="alert">{error}</span>}
		</div>
	)
}
