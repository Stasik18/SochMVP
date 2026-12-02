'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { FormEvent, KeyboardEvent } from 'react'
import type { Unit } from '@prisma/client'

type Product = {
	id: string
	name: string
	category: 'PACKAGING' | 'SPICES' | 'PRODUCTS' | 'RAW_MATERIAL'
	unit: Unit
}

const categories = [
	{ value: 'PACKAGING', label: 'Упаковка' },
	{ value: 'SPICES', label: 'Специи' },
	{ value: 'PRODUCTS', label: 'Продукция' },
	{ value: 'RAW_MATERIAL', label: 'Сырьё' },
] as const

const units: Record<Unit, string> = { KG: 'кг', PCS: 'шт.', ROLL: 'рул.', PACK: 'упак.' }
const packagingUnits: Unit[] = ['KG', 'PCS', 'ROLL', 'PACK']

export default function MovementForm({ products: initialProducts }: { products: Product[] }) {
	const router = useRouter()
	const [products, setProducts] = useState(initialProducts)
	const [category, setCategory] = useState<Product['category']>('PRODUCTS')
	const [productId, setProductId] = useState('')
	const [type, setType] = useState<'INCOME' | 'EXPENSE'>('INCOME')
	const [quantity, setQuantity] = useState('')
	const [comment, setComment] = useState('')
	const [newName, setNewName] = useState('')
	const [newUnit, setNewUnit] = useState<Unit>('KG')
	const [creating, setCreating] = useState(false)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')
	const [success, setSuccess] = useState('')
	const movementInFlight = useRef(false)
	const productInFlight = useRef(false)
	const filtered = useMemo(() => products.filter((product) => product.category === category), [products, category])
	const selectableUnits = category === 'PACKAGING' ? packagingUnits : (['KG'] as Unit[])

	function submitOnEnter(event: KeyboardEvent<HTMLFormElement>) {
		if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
		const target = event.target
		if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return
		if (target instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(target.type)) return

		event.preventDefault()
		event.currentTarget.requestSubmit()
	}

	async function createProduct() {
		if (!newName.trim() || busy || movementInFlight.current || productInFlight.current) return
		if (category !== 'PACKAGING' && newUnit !== 'KG') {
			setError('Для этой категории доступна только единица измерения кг')
			return
		}

		productInFlight.current = true
		setBusy(true)
		setError('')
		setSuccess('')
		try {
			const response = await fetch('/api/products', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: newName.trim(), category, unit: newUnit }),
			})
			const data = await response.json()
			if (!response.ok) {
				setError(data.error || 'Не удалось создать товар')
				return
			}
			setProducts((current) => [...current, data.product])
			setProductId(data.product.id)
			setNewName('')
			setCreating(false)
		} catch {
			setError('Не удалось связаться с сервером. Проверь соединение и повтори попытку.')
		} finally {
			productInFlight.current = false
			setBusy(false)
		}
	}

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (movementInFlight.current || productInFlight.current) return

		movementInFlight.current = true
		setBusy(true)
		setError('')
		setSuccess('')
		try {
			const response = await fetch('/api/movements', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ type, productId, quantity, comment }),
			})
			const data = await response.json()
			if (!response.ok) {
				setError(data.error || 'Не удалось сохранить операцию')
				return
			}

			setProductId('')
			setQuantity('')
			setComment('')
			setSuccess('Операция успешно сохранена')
			router.refresh()
		} catch {
			setError('Не удалось связаться с сервером. Проверь соединение и повтори попытку.')
		} finally {
			movementInFlight.current = false
			setBusy(false)
		}
	}

	return (
		<form onSubmit={submit} onKeyDown={submitOnEnter}>
			<div className="notice">Остатки изменяются только после сохранения операции. История движений сохраняется.</div>
			<div className="form-grid">
				<div className="field">
					<label htmlFor="movement-type">Тип операции</label>
					<select id="movement-type" value={type} onChange={(event) => setType(event.target.value as 'INCOME' | 'EXPENSE')}>
						<option value="INCOME">Приход</option>
						<option value="EXPENSE">Расход</option>
					</select>
				</div>
				<div className="field">
					<label htmlFor="movement-category">Категория</label>
					<select
						id="movement-category"
						value={category}
						onChange={(event) => {
							const nextCategory = event.target.value as Product['category']
							setCategory(nextCategory)
							setProductId('')
							if (nextCategory !== 'PACKAGING') setNewUnit('KG')
						}}
					>
						{categories.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
					</select>
				</div>
				<div className="field full">
					<label htmlFor="movement-product">Наименование товара</label>
					<select id="movement-product" value={productId} onChange={(event) => setProductId(event.target.value)} required>
						<option value="">Выбери товар</option>
						{filtered.map((product) => <option key={product.id} value={product.id}>{product.name} · {units[product.unit]}</option>)}
					</select>
					<button type="button" className="btn secondary" style={{ justifySelf: 'start' }} onClick={() => setCreating((current) => !current)}>
						+ Добавить новый товар
					</button>
				</div>
				{creating && (
					<>
						<div className="field">
							<label htmlFor="new-product-name">Название нового товара</label>
							<input id="new-product-name" value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Например, Свинина по-деревенски" />
						</div>
						<div className="field">
							<label htmlFor="new-product-unit">Единица измерения</label>
							<select id="new-product-unit" value={newUnit} onChange={(event) => setNewUnit(event.target.value as Unit)}>
								{selectableUnits.map((unit) => <option key={unit} value={unit}>{units[unit]}</option>)}
							</select>
						</div>
						<div className="field full">
							<button type="button" className="btn secondary" disabled={busy || !newName.trim() || (category !== 'PACKAGING' && newUnit !== 'KG')} onClick={createProduct}>
								Создать товар
							</button>
						</div>
					</>
				)}
				<div className="field">
					<label htmlFor="movement-quantity">Количество ({productId ? units[products.find((product) => product.id === productId)?.unit || 'KG'] : 'ед.'})</label>
					<input id="movement-quantity" type="number" min="0.001" step="0.001" value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder="0.000" required />
				</div>
				<div className="field full">
					<label htmlFor="movement-comment">Комментарий</label>
					<textarea id="movement-comment" value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Необязательно" />
				</div>
			</div>
			{error && <div className="error" style={{ marginTop: 16 }} role="alert">{error}</div>}
			{success && <div className="success" style={{ marginTop: 16 }} role="status" aria-live="polite">{success}</div>}
			<div className="form-actions">
				<button className="btn" disabled={busy || !productId}>
					{busy ? 'Сохраняю...' : 'Сохранить движение'}
				</button>
			</div>
		</form>
	)
}
