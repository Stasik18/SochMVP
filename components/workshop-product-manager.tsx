'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { isTongueProductName } from '@/lib/workshop-product-name'

type WorkshopProductItem = {
	id: string
	name: string
	isActive: boolean
	sortOrder: number
	_count: { rows: number }
}

export function WorkshopProductManager({ products, canManage }: { products: WorkshopProductItem[]; canManage: boolean }) {
	const router = useRouter()
	const [name, setName] = useState('')
	const [busyId, setBusyId] = useState('')
	const [error, setError] = useState('')
	const [editingId, setEditingId] = useState('')
	const [editName, setEditName] = useState('')

	async function addProduct(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (busyId) return
		setBusyId('new')
		setError('')
		try {
			const response = await fetch('/api/workshop-products', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name, sortOrder: products.length }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error ?? 'Не удалось добавить продукцию')
				return
			}
			setName('')
			router.refresh()
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setBusyId('')
		}
	}

	async function setActive(product: WorkshopProductItem) {
		if (busyId) return
		setBusyId(product.id)
		setError('')
		try {
			const response = await fetch(`/api/workshop-products/${product.id}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ isActive: !product.isActive }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error ?? 'Не удалось изменить доступность продукции')
				return
			}
			router.refresh()
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setBusyId('')
		}
	}

	async function saveProduct(product: WorkshopProductItem) {
		if (busyId || !editName.trim()) return
		setBusyId(product.id)
		setError('')
		try {
			const response = await fetch(`/api/workshop-products/${product.id}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: editName }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error ?? 'Не удалось изменить продукцию')
				return
			}
			setEditingId('')
			router.refresh()
		} catch {
			setError('Не удалось связаться с сервером')
		} finally {
			setBusyId('')
		}
	}

	return (
		<section className="panel workshop-products-panel">
			<div className="panel-head">
				<h2 className="panel-title">Продукция цеха</h2>
			</div>
				<form className="workshop-product-form" onSubmit={addProduct}>
				<div className="field">
					<label htmlFor="workshop-product-name">Наименование</label>
					<input id="workshop-product-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required />
				</div>
					<button className="btn" type="submit" disabled={!name.trim() || Boolean(busyId)}>{busyId === 'new' ? 'Добавляем…' : 'Добавить'}</button>
			</form>
				<p className="workshop-product-hint">Для наименования «Язык» используются чистый вход и выход массажёра. Для остальных наименований доступны показатели входа, инъектора и массажёра.</p>
			{error && <p className="workshop-error workshop-products-error" role="alert">{error}</p>}
			<div className="workshop-product-list">
				{products.map((product) => (
					<div className="workshop-product-item" key={product.id}>
							{editingId === product.id ? <div className="workshop-product-edit">
								<div className="field"><label htmlFor={`product-name-${product.id}`}>Наименование</label><input id={`product-name-${product.id}`} value={editName} onChange={(event) => setEditName(event.target.value)} maxLength={120} required /></div>
								<div className="workshop-product-actions"><button className="btn" type="button" disabled={!editName.trim() || Boolean(busyId)} onClick={() => saveProduct(product)}>{busyId === product.id ? 'Сохраняем…' : 'Сохранить'}</button><button className="btn secondary" type="button" onClick={() => setEditingId('')}>Отмена</button></div>
							</div> : <div>
								<strong>{product.name}</strong>
								<span>{isTongueProductName(product.name) ? 'Чистый вход и выход массажёра' : 'Вход, инъектор и массажёр'} · строк: {product._count.rows} · {product.isActive ? 'активна' : 'неактивна'}</span>
							</div>}
							{canManage && editingId !== product.id && <div className="workshop-product-actions">
								<button className="btn secondary" type="button" disabled={Boolean(busyId)} onClick={() => { setEditingId(product.id); setEditName(product.name) }}>Изменить</button>
								<button className="btn secondary" type="button" disabled={Boolean(busyId)} onClick={() => setActive(product)}>{busyId === product.id ? 'Сохраняем…' : product.isActive ? 'Выключить' : 'Включить'}</button>
							</div>}
					</div>
				))}
			</div>
		</section>
	)
}
