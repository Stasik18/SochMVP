export type WorkshopImportRowValues = {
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

import { isTongueProductName } from '@/lib/workshop-product-name'

export type WorkshopImportProduct = { id: string; name: string }

const weightPattern = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/

export function normalizeWorkshopWeight(value: string) {
	return value.trim().replace(/\s/g, '').replace(',', '.')
}

export function isValidWorkshopWeight(value: string) {
	return weightPattern.test(normalizeWorkshopWeight(value))
}

function milli(value: string) {
	const normalized = normalizeWorkshopWeight(value)
	if (!weightPattern.test(normalized)) return null
	const [whole, fraction = ''] = normalized.split('.')
	return Number(whole) * 1000 + Number(fraction.padEnd(3, '0'))
}

export function deriveWorkshopCleanWeight(inputGross: string, tareWeight: string) {
	const gross = milli(inputGross)
	const tare = milli(tareWeight)
	if (gross === null || tare === null) return null
	const result = gross - tare
	const sign = result < 0 ? '-' : ''
	const absolute = Math.abs(result)
	const whole = Math.floor(absolute / 1000)
	const fraction = String(absolute % 1000).padStart(3, '0').replace(/0+$/, '')
	return `${sign}${whole}${fraction ? `.${fraction}` : ''}`
}

export function workshopInputMatchesGrossAndTare(inputGross: string, tareWeight: string, inputNet: string) {
	if (!inputGross || !tareWeight || !inputNet) return true
	const gross = milli(inputGross)
	const tare = milli(tareWeight)
	const net = milli(inputNet)
	return gross === null || tare === null || net === null || gross - tare === net
}

export function isValidWorkshopDate(value: string) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
	const date = new Date(`${value}T00:00:00.000Z`)
	return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function positive(value: string) {
	const parsed = milli(value)
	return parsed !== null && parsed > 0
}

function nonnegative(value: string) {
	return value === '' || milli(value) !== null
}

function serverIssueResolved(issue: string, row: WorkshopImportRowValues, duplicateNumbers: Set<string>, productExists: boolean, producedProductExists: boolean, validCardDate: boolean, isTongue: boolean) {
	const normalizedIssue = issue.toLocaleLowerCase('ru-RU')
	if (normalizedIssue.includes('некорректный вес')) {
		const field = issue.match(/^«([^»]+)»/)?.[1]
		const value = field === 'Грязный вход' ? row.inputGross
			: field === 'Рикша' ? row.tareWeight
				: field === 'Чистый вход из Excel' ? row.inputNet
					: field === 'Чистый вес после массажёра из Excel' ? row.massageNet
				: field === 'Грязный вес после инъектора' ? row.injectorGross
					: field === 'Грязный вес после массажёра' ? row.massageGross : null
		return value !== null && value !== undefined && (value === '' || isValidWorkshopWeight(value))
	}
	if (normalizedIssue.includes('чистый вход')) {
		if (isTongue) return positive(row.inputNet)
		const derived = row.inputGross && row.tareWeight ? deriveWorkshopCleanWeight(row.inputGross, row.tareWeight) : null
		return derived !== null && positive(derived)
	}
	if (normalizedIssue.includes('инъектора')) {
		const derived = row.injectorGross && row.tareWeight ? deriveWorkshopCleanWeight(row.injectorGross, row.tareWeight) : null
		return derived !== null && positive(derived)
	}
	if (normalizedIssue.includes('массажёра')) {
		if (isTongue) return row.massageNet === '' || positive(row.massageNet)
		const derived = row.massageGross && row.tareWeight ? deriveWorkshopCleanWeight(row.massageGross, row.tareWeight) : null
		return derived !== null && positive(derived)
	}
	if (/неотрицательным числом/i.test(normalizedIssue)) {
		return [row.inputGross, row.tareWeight, row.injectorGross, row.massageGross].every((value) => value === '' || nonnegative(value))
	}
	if (issue.startsWith('Номер операции')) {
		const numberValid = /^\d+$/.test(row.rowNumber) && Number.isSafeInteger(Number(row.rowNumber)) && Number(row.rowNumber) > 0
		return issue.includes('повторяется') ? numberValid && !duplicateNumbers.has(row.rowNumber) : numberValid
	}
	if (normalizedIssue.includes('произведённая продукция')) return producedProductExists
	if (normalizedIssue.includes('продукция')) return productExists
	if (normalizedIssue.includes('дата операции') || normalizedIssue.includes('дата')) return validCardDate
	return false
}

export function validateWorkshopImportRows(
	rows: WorkshopImportRowValues[],
	products: WorkshopImportProduct[],
	date: string,
	producedProducts: WorkshopImportProduct[] = [],
) {
	const numberCounts = new Map<string, number>()
	for (const row of rows) numberCounts.set(row.rowNumber, (numberCounts.get(row.rowNumber) ?? 0) + 1)
	const duplicateNumbers = new Set([...numberCounts].filter(([, count]) => count > 1).map(([number]) => number))
	return rows.map((row) => {
		const selectedProduct = products.find((product) => product.id === row.productId)
		const productExists = Boolean(selectedProduct)
		const producedProductExists = Boolean(producedProducts.find((product) => product.id === row.producedProductId))
		const isTongue = isTongueProductName(selectedProduct?.name ?? row.productName)
		const issues: string[] = []
		const number = Number(row.rowNumber)
		if (!/^\d+$/.test(row.rowNumber) || !Number.isSafeInteger(number) || number < 1) {
			issues.push('Номер операции должен быть целым положительным числом')
		} else if (duplicateNumbers.has(row.rowNumber)) {
			issues.push(`Номер операции ${row.rowNumber} повторяется в файле`)
		}
		if (!productExists) issues.push(row.productName ? `Продукция «${row.productName}» отсутствует в справочнике` : 'Не указана продукция')
		if (!producedProductExists) issues.push(row.producedProductName
			? `Произведённая продукция «${row.producedProductName}» отсутствует в справочнике готовой продукции`
			: 'Не указана произведённая продукция')
		for (const [label, value] of [
			['Грязный вход', row.inputGross], ['Рикша', row.tareWeight],
			['Грязный вес после инъектора', row.injectorGross], ['Грязный вес после массажёра', row.massageGross],
			['Чистый вход', row.inputNet], ['Чистый выход массажёра', row.massageNet],
		] as const) {
			if (value !== '' && !isValidWorkshopWeight(value)) issues.push(`«${label}»: некорректный вес`)
		}
		if (isTongue) {
			if (row.inputNet === '' || !positive(row.inputNet)) issues.push('Для «Языка» укажите положительный чистый вход из Excel')
			if (row.massageNet !== '' && !positive(row.massageNet)) issues.push('Чистый выход массажёра для «Языка» должен быть больше нуля')
		} else {
			const inputNet = row.inputGross && row.tareWeight ? deriveWorkshopCleanWeight(row.inputGross, row.tareWeight) : null
			if (row.inputGross === '' || row.tareWeight === '') issues.push('Для расчёта чистого входа укажите грязный вход и рикшу')
			else if (inputNet !== null && !positive(inputNet)) issues.push('Чистый вход должен быть больше нуля')
		}
		if (!isTongue) {
			for (const [label, gross] of [['инъектора', row.injectorGross], ['массажёра', row.massageGross]] as const) {
				if (gross !== '' && row.tareWeight === '') issues.push(`Укажите рикшу для расчёта чистого веса после ${label}`)
				else if (gross !== '' && row.tareWeight !== '') {
					const clean = deriveWorkshopCleanWeight(gross, row.tareWeight)
					if (clean !== null && !positive(clean)) issues.push(`Чистый вес после ${label} должен быть больше нуля`)
				}
			}
		}
		for (const issue of row.serverIssues) {
			if (!serverIssueResolved(issue, row, duplicateNumbers, productExists, producedProductExists, isValidWorkshopDate(date), isTongue)) issues.push(issue)
		}
		return [...new Set(issues)]
	})
}
