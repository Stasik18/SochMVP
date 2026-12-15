'use client'

import { useMemo, useState, type ChangeEvent } from 'react'
import { useRouter } from 'next/navigation'
import { deriveWorkshopCleanWeight, isValidWorkshopDate, normalizeWorkshopWeight, validateWorkshopImportRows } from '@/lib/workshop-import-validation'
import { isTongueProductName } from '@/lib/workshop-product-name'

type Product = { id: string; name: string }
type ImportRow = {
	key: string
	rowNumber: string
	dateRaw: string
	productName: string
	productId: string
	producedProductName: string
	producedProductId: string
	inputGross: string
	tareWeight: string
	inputNet: string
	injectorGross: string
	massageGross: string
	massageNet: string
	excelInputNet: string | null
	excelInjectorNet: string | null
	excelMassageNet: string | null
	excelInjectorGrowthPercent: string | null
	excelMassageLossPercent: string | null
	excelTotalGrowthPercent: string | null
	serverIssues: string[]
}
type ServerRow = Omit<ImportRow, 'key' | 'rowNumber' | 'productId' | 'producedProductId' | 'serverIssues' | 'inputNet' | 'massageNet'> & {
	inputNet: string | null
	massageNet: string | null
	rowNumber: number | null
	productId: string | null
	producedProductId: string | null
	issues: string[]
}
type ImportEditableField = 'rowNumber' | 'productName' | 'inputGross' | 'tareWeight' | 'inputNet' | 'injectorGross' | 'massageGross' | 'massageNet'

const cleanId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`

function normalizedWeight(value: string) {
	return normalizeWorkshopWeight(value)
}

export function WorkshopExcelImport() {
	const router = useRouter()
	const [file, setFile] = useState<File | null>(null)
	const [rows, setRows] = useState<ImportRow[]>([])
	const [products, setProducts] = useState<Product[]>([])
	const [date, setDate] = useState('')
	const [dateRaw, setDateRaw] = useState('')
	const [previewReady, setPreviewReady] = useState(false)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')
	const [notice, setNotice] = useState('')

	const [producedProducts, setProducedProducts] = useState<Product[]>([])
	const rowIssues = useMemo(() => validateWorkshopImportRows(rows, products, date, producedProducts), [rows, products, date, producedProducts])
	const dateIssue = !isValidWorkshopDate(date)
	const issuesCount = rowIssues.reduce((sum, issues) => sum + issues.length, 0) + (dateIssue ? 1 : 0)

	function selectFile(event: ChangeEvent<HTMLInputElement>) {
		const selected = event.target.files?.[0] ?? null
		setFile(selected)
		setPreviewReady(false)
		setRows([])
		setError('')
		setNotice('')
	}

	async function preview() {
		if (!file || busy) return
		setBusy(true)
		setError('')
		setNotice('')
		try {
			const form = new FormData()
			form.set('file', file)
			const response = await fetch('/api/workshop-days/import-preview', { method: 'POST', body: form })
			const result = await response.json().catch(() => null)
			if (!response.ok) { setError(result?.error ?? 'Не удалось прочитать файл'); return }
			setProducts(result.products ?? [])
			setProducedProducts(result.producedProducts ?? [])
			setDate(result.date ?? '')
			setDateRaw(result.dateRaw ?? '')
			setRows((result.operations as ServerRow[]).map((row) => ({
				key: cleanId(),
				rowNumber: row.rowNumber === null ? '' : String(row.rowNumber),
				dateRaw: row.dateRaw,
				productName: row.productName,
				productId: row.productId ?? '',
				producedProductName: row.producedProductName,
				producedProductId: row.producedProductId ?? '',
				inputGross: row.inputGross ?? '', tareWeight: row.tareWeight ?? '', inputNet: row.inputNet ?? '',
				injectorGross: row.injectorGross ?? '', massageGross: row.massageGross ?? '',
				massageNet: row.massageNet ?? '',
				excelInputNet: row.excelInputNet, excelInjectorNet: row.excelInjectorNet, excelMassageNet: row.excelMassageNet,
				excelInjectorGrowthPercent: row.excelInjectorGrowthPercent,
				excelMassageLossPercent: row.excelMassageLossPercent,
				excelTotalGrowthPercent: row.excelTotalGrowthPercent,
				serverIssues: row.issues ?? [],
			})))
			setPreviewReady(true)
			setNotice(`Найдено строк: ${result.operations.length}. Проверьте дату и значения перед созданием черновика.`)
		} catch {
			setError('Не удалось связаться с сервером')
		} finally { setBusy(false) }
	}

	function updateRow(key: string, field: ImportEditableField, value: string) {
		setRows((current) => current.map((row) => {
			if (row.key !== key) return row
			const updated = { ...row }
			if (field === 'rowNumber') updated.rowNumber = value
			if (field === 'productName') updated.productName = value
			if (field === 'inputGross') updated.inputGross = value
			if (field === 'tareWeight') updated.tareWeight = value
			if (field === 'inputNet') updated.inputNet = value
			if (field === 'injectorGross') updated.injectorGross = value
			if (field === 'massageGross') updated.massageGross = value
			if (field === 'massageNet') updated.massageNet = value
			return updated
		}))
	}

	function changeProduct(row: ImportRow, productId: string) {
		const product = products.find((item) => item.id === productId)
		setRows((current) => current.map((item) => item.key === row.key ? {
			...item,
			productId,
			productName: product?.name ?? item.productName,
		} : item))
	}

	function changeProducedProduct(row: ImportRow, producedProductId: string) {
		const product = producedProducts.find((item) => item.id === producedProductId)
		setRows((current) => current.map((item) => item.key === row.key ? {
			...item,
			producedProductId,
			producedProductName: product?.name ?? item.producedProductName,
		} : item))
	}

	function addRow() {
		const next = rows.reduce((max, row) => Math.max(max, Number(row.rowNumber) || 0), 0) + 1
		setRows((current) => [...current, {
			key: cleanId(), rowNumber: String(next), dateRaw, productName: '', productId: '', producedProductName: '', producedProductId: '',
			inputGross: '', tareWeight: '', inputNet: '', injectorGross: '', massageGross: '', massageNet: '',
			excelInputNet: null, excelInjectorNet: null, excelMassageNet: null,
			excelInjectorGrowthPercent: null, excelMassageLossPercent: null, excelTotalGrowthPercent: null,
			serverIssues: [],
		}])
	}

	async function save() {
		if (busy || !previewReady || issuesCount > 0) return
		setBusy(true)
		setError('')
		try {
			const response = await fetch('/api/workshop-days/import', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					date,
					rows: rows.map((row) => {
						const tongue = isTongueProductName(products.find((product) => product.id === row.productId)?.name ?? row.productName)
						return {
							clientRequestId: cleanId(), rowNumber: Number(row.rowNumber), productId: row.productId, producedProductId: row.producedProductId,
							inputGross: normalizedWeight(row.inputGross) || null,
							tareWeight: normalizedWeight(row.tareWeight) || null,
							injectorGross: normalizedWeight(row.injectorGross) || null,
							massageGross: normalizedWeight(row.massageGross) || null,
							...(tongue ? { inputNet: normalizedWeight(row.inputNet) || null, massageNet: normalizedWeight(row.massageNet) || null } : {}),
						}
					}),
				}),
			})
			const result = await response.json().catch(() => null)
			if (!response.ok) { setError(result?.error ?? 'Не удалось создать карточку'); return }
			router.push(`/workshop/${result.day.id}`)
			router.refresh()
		} catch {
			setError('Не удалось связаться с сервером. Проверьте список карточек, прежде чем повторять импорт.')
		} finally { setBusy(false) }
	}

	return (
		<section className="workshop-import">
			<div className="workshop-import-upload">
				<div className="field">
					<label htmlFor="workshop-excel-file">Файл исходного Excel-шаблона (.xlsx), до 5 МБ</label>
					<input id="workshop-excel-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={selectFile} />
				</div>
				<button className="btn secondary" type="button" disabled={!file || busy} onClick={preview}>{busy ? 'Проверяем…' : 'Проверить и показать строки'}</button>
			</div>
			{error && <p className="workshop-error" role="alert">{error}</p>}
			{notice && <p className="workshop-import-notice" role="status">{notice}</p>}
			{previewReady && <>
				<div className="workshop-import-date field">
					<label htmlFor="workshop-import-date">Дата дневной карточки{dateRaw ? ` · в файле: ${dateRaw}` : ''}</label>
					<input id="workshop-import-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
					{dateIssue && <small className="workshop-import-field-error">{date ? 'Укажите существующую календарную дату.' : dateRaw ? 'В файле дата указана без года. Укажите полную дату.' : 'Укажите дату карточки.'}</small>}
				</div>
				<div className="workshop-import-rows">
					{rows.map((row, index) => {
						const tongue = isTongueProductName(products.find((product) => product.id === row.productId)?.name ?? row.productName)
						return <article className="workshop-import-row" key={row.key}>
							<div className="workshop-import-row-head"><strong>Строка Excel · операция №{row.rowNumber || '—'} · дата в файле: {row.dateRaw || 'не указана'}</strong><button className="btn secondary" type="button" onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}>Удалить</button></div>
							<div className="workshop-import-fields">
								<div className="field"><label htmlFor={`import-number-${row.key}`}>№ операции</label><input id={`import-number-${row.key}`} type="number" min="1" step="1" value={row.rowNumber} onChange={(event) => updateRow(row.key, 'rowNumber', event.target.value)} /></div>
								<div className="field workshop-import-product"><label htmlFor={`import-product-${row.key}`}>Продукция</label><select id={`import-product-${row.key}`} value={row.productId} onChange={(event) => changeProduct(row, event.target.value)}><option value="">Не сопоставлено: {row.productName || 'выберите продукцию'}</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></div>
								<div className="field workshop-import-product"><label htmlFor={`import-produced-product-${row.key}`}>Произведённая продукция</label><select id={`import-produced-product-${row.key}`} value={row.producedProductId} onChange={(event) => changeProducedProduct(row, event.target.value)}><option value="">{row.producedProductName ? `Не сопоставлено: ${row.producedProductName}` : 'Выберите готовую продукцию'}</option>{producedProducts.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></div>
								<ImportWeightField id={`import-gross-${row.key}`} label="Грязный вход, кг" value={row.inputGross} onChange={(value) => updateRow(row.key, 'inputGross', value)} />
								<ImportWeightField id={`import-tare-${row.key}`} label="Рикша, кг" value={row.tareWeight} onChange={(value) => updateRow(row.key, 'tareWeight', value)} />
								<ImportWeightField id={`import-net-${row.key}`} label={tongue ? 'Чистый вход, кг' : 'Чистый вход, кг · расчёт'} value={tongue ? row.inputNet : cleanPreview(row.inputGross, row.tareWeight)} onChange={tongue ? (value) => updateRow(row.key, 'inputNet', value) : undefined} readOnly={!tongue} />
								{!tongue && <>
									<ImportWeightField id={`import-injector-gross-${row.key}`} label="Грязный вес после инъектора, кг" value={row.injectorGross} onChange={(value) => updateRow(row.key, 'injectorGross', value)} optional />
									<ImportWeightField id={`import-injector-${row.key}`} label="Чистый вес после инъектора, кг · расчёт" value={cleanPreview(row.injectorGross, row.tareWeight)} readOnly optional />
								</>}
								<ImportWeightField id={`import-massage-gross-${row.key}`} label="Грязный вес после массажёра, кг" value={row.massageGross} onChange={(value) => updateRow(row.key, 'massageGross', value)} optional />
								<ImportWeightField id={`import-massage-${row.key}`} label={tongue ? 'Чистый выход массажёра, кг' : 'Чистый вес после массажёра, кг · расчёт'} value={tongue ? row.massageNet : cleanPreview(row.massageGross, row.tareWeight)} onChange={tongue ? (value) => updateRow(row.key, 'massageNet', value) : undefined} readOnly={!tongue} optional />
								{(row.excelInputNet || row.excelInjectorNet || row.excelMassageNet || row.excelInjectorGrowthPercent || row.excelMassageLossPercent || row.excelTotalGrowthPercent) && <p className="workshop-import-notice">Значения из Excel: чистый вход — {row.excelInputNet ?? '—'} кг; чистый вес после инъектора — {row.excelInjectorNet ?? '—'} кг; чистый вес после массажёра — {row.excelMassageNet ?? '—'} кг; прирост инъектора — {row.excelInjectorGrowthPercent ?? '—'}%; убыль массажёра — {row.excelMassageLossPercent ?? '—'}%; общий прирост — {row.excelTotalGrowthPercent ?? '—'}%. Для обычной продукции карточка пересчитает чистые веса и проценты по грязным весам.</p>}
							</div>
							{rowIssues[index].length > 0 && <ul className="workshop-import-field-errors">{rowIssues[index].map((issue) => <li key={issue}>{issue}</li>)}</ul>}
						</article>
					})}
				</div>
				<div className="workshop-import-actions">
					<button className="btn secondary" type="button" onClick={addRow}>Добавить строку</button>
					<button className="btn" type="button" disabled={busy || issuesCount > 0 || rows.length === 0} onClick={save}>{busy ? 'Создаём черновик…' : 'Создать карточку DRAFT'}</button>
				</div>
				{issuesCount > 0 && <p className="workshop-import-field-error" role="status">Исправьте ошибки перед сохранением: {issuesCount}</p>}
			</>}
		</section>
	)
}

function cleanPreview(gross: string, tare: string) {
	return gross !== '' && tare !== '' ? deriveWorkshopCleanWeight(gross, tare) ?? '' : ''
}

function ImportWeightField({ id, label, value, onChange, optional = false, readOnly = false }: { id: string; label: string; value: string; onChange?: (value: string) => void; optional?: boolean; readOnly?: boolean }) {
	return <div className="field"><label htmlFor={id}>{label}</label><input id={id} type="text" inputMode="decimal" value={value} onChange={(event) => onChange?.(event.target.value)} readOnly={readOnly} required={!optional && !readOnly} /></div>
}
