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
type LotOption = { id: string; productId: string; number: string; remainingQuantity: string; createdAt: string; expiryDate: string | null }
type UnallocatedOption = { id: string; productId: string; quantity: string }

const categories = [
	{ value: 'PACKAGING', label: 'Упаковка' },
	{ value: 'SPICES', label: 'Специи' },
	{ value: 'PRODUCTS', label: 'Продукция' },
	{ value: 'RAW_MATERIAL', label: 'Сырьё' },
] as const

const units: Record<Unit, string> = { KG: 'кг', PCS: 'шт.', ROLL: 'рул.', PACK: 'упак.' }
const packagingUnits: Unit[] = ['KG', 'PCS', 'ROLL', 'PACK']

function newRequestId() {
	if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
	return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
		const random = Math.random() * 16 | 0
		return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16)
	})
}

export default function MovementForm({ products: initialProducts, lots, unallocatedStock }: { products: Product[]; lots: LotOption[]; unallocatedStock: UnallocatedOption[] }) {
	const router = useRouter()
	const [products, setProducts] = useState(initialProducts)
	const [category, setCategory] = useState<Product['category']>('PRODUCTS')
	const [productId, setProductId] = useState('')
	const [type, setType] = useState<'INCOME' | 'EXPENSE'>('INCOME')
	const [quantity, setQuantity] = useState('')
	const [batch, setBatch] = useState('')
	const [expiryDate, setExpiryDate] = useState('')
	const [stockSource, setStockSource] = useState('')
	const [comment, setComment] = useState('')
	const [newName, setNewName] = useState('')
	const [newUnit, setNewUnit] = useState<Unit>('KG')
	const [creating, setCreating] = useState(false)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')
	const [success, setSuccess] = useState('')
	const movementInFlight = useRef(false)
	const productInFlight = useRef(false)
	const movementRequestId = useRef<string | null>(null)
	const filtered = useMemo(() => products.filter((product) => product.category === category), [products, category])
	const productLots = useMemo(() => lots.filter((lot) => lot.productId === productId), [lots, productId])
	const productUnallocated = unallocatedStock.find((stock) => stock.productId === productId)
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
		const requestId = movementRequestId.current ?? newRequestId()
		movementRequestId.current = requestId
		const selectedLot = stockSource.startsWith('lot:') ? productLots.find((lot) => `lot:${lot.id}` === stockSource) : null
		const usingUnallocated = stockSource.startsWith('legacy:')
		try {
			const response = await fetch('/api/movements', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					type, productId, quantity, comment,
					...(type === 'INCOME'
						? { batch: batch.trim() || null, expiryDate: expiryDate || null }
						: {
							batch: selectedLot?.number ?? (usingUnallocated ? 'Неизвестная партия' : null),
							inventoryLotId: selectedLot?.id ?? null,
							useUnallocatedStock: usingUnallocated,
						}),
					...(requestId ? { clientRequestId: requestId } : {}),
				}),
			})
			const data = await response.json()
			if (!response.ok) {
				if (response.status < 500) movementRequestId.current = null
				setError(data.error || 'Не удалось сохранить операцию')
				return
			}

			movementRequestId.current = null
			setProductId('')
			setQuantity('')
			setBatch('')
			setExpiryDate('')
			setStockSource('')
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
					<select id="movement-type" value={type} onChange={(event) => { setType(event.target.value as 'INCOME' | 'EXPENSE'); setStockSource('') }}>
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
							setStockSource('')
							if (nextCategory !== 'PACKAGING') setNewUnit('KG')
						}}
					>
						{categories.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
					</select>
				</div>
				<div className="field full">
					<label htmlFor="movement-product">Наименование товара</label>
					<select id="movement-product" value={productId} onChange={(event) => { setProductId(event.target.value); setStockSource('') }} required>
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
				{type === 'INCOME' ? <>
					<div className="field">
						<label htmlFor="movement-batch">Номер партии</label>
						<input id="movement-batch" value={batch} onChange={(event) => setBatch(event.target.value)} maxLength={80} required placeholder="Например, 89" />
					</div>
					<div className="field">
						<label htmlFor="movement-expiry">Срок годности</label>
						<input id="movement-expiry" type="date" value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} />
					</div>
				</> : <div className="field full">
					<label htmlFor="movement-stock-source">Партия для расхода</label>
					<select id="movement-stock-source" value={stockSource} onChange={(event) => setStockSource(event.target.value)} required>
						<option value="">Выберите партию</option>
						{productLots.map((lot) => <option key={lot.id} value={`lot:${lot.id}`}>
							{lot.number ? `Партия №${lot.number}` : `Партия без номера от ${formatIsoDate(lot.createdAt)}`}{lot.expiryDate ? ` · годна до ${formatIsoDate(lot.expiryDate)}` : ''} · {lot.remainingQuantity} {units[products.find((item) => item.id === productId)?.unit ?? 'KG']}
						</option>)}
						{productUnallocated && Number(productUnallocated.quantity) > 0 && <option value={`legacy:${productUnallocated.id}`}>
							Без установленной партии · нераспределённый остаток {productUnallocated.quantity} {units[products.find((item) => item.id === productId)?.unit ?? 'KG']}
						</option>}
					</select>
				</div>}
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

function formatIsoDate(value: string) {
	return value.slice(0, 10).split('-').reverse().join('.')
}
