import { inflateRawSync } from 'node:zlib'
import { Prisma } from '@prisma/client'
import { calculateWorkshopRow } from '@/lib/workshop-calculations'
import { isValidWorkshopWeight } from '@/lib/workshop-import-validation'
import { isTongueProductName } from '@/lib/workshop-product-name'

const EXPECTED_SHEETS = ['Движение цеха', 'Расчёты']
const EXPECTED_HEADERS = [
	'Дата', '№', 'Наименование', 'Вход: грязный вес, кг', 'Вход: рикша, кг',
	'Вход: чистый вес, кг', 'После инъектора: грязный вес, кг', 'После инъектора: чистый вес, кг',
	'После массажёра: грязный вес, кг', 'После массажёра: чистый вес, кг',
	'Прирост после инъектора, %', 'Убыль после массажёра, %', 'Общий прирост после массажёра, %',
	'Произведённая продукция',
]
const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024

export type ImportedExcelOperation = {
	rowNumber: number | null
	dateRaw: string
	date: string | null
	productName: string
	productId: string | null
	producedProductName: string
	producedProductId: string | null
	inputGross: string | null
	tareWeight: string | null
	inputNet: string | null
	injectorGross: string | null
	massageGross: string | null
	injectorNet: string | null
	massageNet: string | null
	excelInputNet: string | null
	excelInjectorNet: string | null
	excelMassageNet: string | null
	excelInjectorGrowthPercent: string | null
	excelMassageLossPercent: string | null
	excelTotalGrowthPercent: string | null
	issues: string[]
}

type ZipEntry = { name: string; method: number; compressedSize: number; size: number; offset: number }

function readZip(buffer: Buffer) {
	if (buffer.length > MAX_FILE_BYTES) throw new Error('Файл должен быть не больше 5 МБ')
	if (buffer.length < 22) throw new Error('Файл не является корректной книгой XLSX')
	let eocd = -1
	for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 65_557); offset--) {
		if (buffer.readUInt32LE(offset) === 0x06054b50) { eocd = offset; break }
	}
	if (eocd < 0) throw new Error('Файл не является корректной книгой XLSX')
	const count = buffer.readUInt16LE(eocd + 10)
	const centralSize = buffer.readUInt32LE(eocd + 12)
	let cursor = buffer.readUInt32LE(eocd + 16)
	if (count > 100 || centralSize > buffer.length || cursor + centralSize > eocd) throw new Error('Структура XLSX недопустима')
	const entries = new Map<string, ZipEntry>()
	let totalSize = 0
	for (let index = 0; index < count; index++) {
		if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Структура XLSX повреждена')
		const flags = buffer.readUInt16LE(cursor + 8)
		const method = buffer.readUInt16LE(cursor + 10)
		const compressedSize = buffer.readUInt32LE(cursor + 20)
		const size = buffer.readUInt32LE(cursor + 24)
		const nameLength = buffer.readUInt16LE(cursor + 28)
		const extraLength = buffer.readUInt16LE(cursor + 30)
		const commentLength = buffer.readUInt16LE(cursor + 32)
		const offset = buffer.readUInt32LE(cursor + 42)
		const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength)
		if ((flags & 1) !== 0 || ![0, 8].includes(method)) throw new Error('Зашифрованные и неподдерживаемые XLSX-файлы нельзя импортировать')
		if (name.startsWith('/') || name.split('/').includes('..')) throw new Error('Недопустимый путь внутри XLSX')
		if (size > MAX_UNCOMPRESSED_BYTES || compressedSize > MAX_FILE_BYTES) throw new Error('Слишком большой элемент внутри XLSX')
		totalSize += size
		if (totalSize > MAX_UNCOMPRESSED_BYTES) throw new Error('Содержимое XLSX превышает допустимый размер')
		entries.set(name, { name, method, compressedSize, size, offset })
		cursor += 46 + nameLength + extraLength + commentLength
	}
	return {
		get(name: string) {
			const entry = entries.get(name)
			if (!entry) return null
			const header = entry.offset
			if (buffer.readUInt32LE(header) !== 0x04034b50) throw new Error('Структура XLSX повреждена')
			const nameLength = buffer.readUInt16LE(header + 26)
			const extraLength = buffer.readUInt16LE(header + 28)
			const start = header + 30 + nameLength + extraLength
			const data = buffer.subarray(start, start + entry.compressedSize)
			const uncompressed = entry.method === 0 ? Buffer.from(data) : inflateRawSync(data, { maxOutputLength: MAX_UNCOMPRESSED_BYTES })
			if (uncompressed.length !== entry.size) throw new Error('Размер элемента XLSX не совпадает с заголовком')
			return uncompressed.toString('utf8')
		},
	}
}

function decodeXml(value: string) {
	if (/<!DOCTYPE|<!ENTITY/i.test(value)) throw new Error('XLSX с пользовательскими XML-сущностями не поддерживается')
	return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, code: string) => {
		if (code === 'amp') return '&'
		if (code === 'lt') return '<'
		if (code === 'gt') return '>'
		if (code === 'quot') return '"'
		if (code === 'apos') return "'"
		const number = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
		return Number.isFinite(number) ? String.fromCodePoint(number) : entity
	})
}

function attr(tag: string, name: string) {
	const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
	return tag.match(new RegExp(`(?:^|\\s)${escaped}="([^"]*)"`))?.[1] ?? null
}

function columnIndex(reference: string) {
	const letters = reference.match(/^[A-Z]+/i)?.[0]?.toUpperCase()
	if (!letters) return -1
	let result = 0
	for (const letter of letters) result = result * 26 + letter.charCodeAt(0) - 64
	return result - 1
}

function cellValue(xml: string, shared: string[]) {
	const type = attr(xml.slice(0, xml.indexOf('>') + 1), 't')
	const value = xml.match(/<v[^>]*>([\s\S]*?)<\/v>/)?.[1]
	if (type === 'inlineStr') return decodeXml([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((match) => match[1]).join(''))
	if (value === undefined) return ''
	const decoded = decodeXml(value)
	if (type === 's') return shared[Number(decoded)] ?? ''
	if (type === 'str') return decoded
	return decoded
}

function parseSheet(xml: string, shared: string[]) {
	const rows = new Map<number, Map<number, string>>()
	for (const match of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
		const rowNumber = Number(attr(match[1], 'r'))
		if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > 1000) throw new Error('В таблице недопустимое количество строк')
		const values = new Map<number, string>()
		for (const cellMatch of match[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
			const reference = attr(cellMatch[1], 'r') ?? ''
			const index = columnIndex(reference)
			if (index < 0 || index > 30) continue
			const content = cellMatch[2] ?? ''
			values.set(index, cellValue(`${cellMatch[1]}>${content}`, shared))
		}
		rows.set(rowNumber, values)
	}
	return rows
}

function workbookSheets(files: ReturnType<typeof readZip>) {
	const workbook = files.get('xl/workbook.xml')
	const relsXml = files.get('xl/_rels/workbook.xml.rels')
	if (!workbook || !relsXml) throw new Error('В файле отсутствует структура книги Excel')
	const rels = new Map<string, string>()
	for (const match of relsXml.matchAll(/<Relationship\b([^>]*)\/?\s*>/g)) {
		const id = attr(match[1], 'Id')
		const target = attr(match[1], 'Target')
		if (id && target) rels.set(id, target.replace(/^\//, '').startsWith('xl/') ? target.replace(/^\//, '') : `xl/${target.replace(/^\//, '')}`)
	}
	const sheets: Array<{ name: string; path: string }> = []
	for (const match of workbook.matchAll(/<sheet\b([^>]*)\/?\s*>/g)) {
		const name = attr(match[1], 'name')
		const relationshipId = attr(match[1], 'r:id')
		const path = relationshipId ? rels.get(relationshipId) : null
		if (name && path) sheets.push({ name: decodeXml(name), path })
	}
	return sheets
}

function normalizeDate(raw: string) {
	const value = raw.trim()
	const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
	const ru = value.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?$/)
	let year: number | null = null
	let month: number
	let day: number
	if (iso) { year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]) }
	else if (ru) { day = Number(ru[1]); month = Number(ru[2]); year = ru[3] ? Number(ru[3]) : null }
	else if (/^\d+(?:\.\d+)?$/.test(value)) {
		const serial = Number(value)
		if (serial >= 1 && serial <= 100_000) {
			const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000)
			year = date.getUTCFullYear(); month = date.getUTCMonth() + 1; day = date.getUTCDate()
		} else return null
	} else return null
	if (day < 1 || day > 31 || month < 1 || month > 12) return null
	if (year === null) return null
	const date = new Date(Date.UTC(year, month - 1, day))
	return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
		? `${year.toString().padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
		: null
}

function weight(raw: string, label: string, issues: string[]) {
	const value = raw.trim().replace(/\s/g, '').replace(',', '.')
	if (!value || value === '—' || value === '-') return null
	if (!isValidWorkshopWeight(value)) {
		issues.push(`«${label}»: некорректный вес`)
		return value
	}
	return value
}

function referenceNumber(raw: string) {
	const value = raw.trim()
	if (!value || value === '—' || value === '-') return null
	return value.replace(/\s/g, '').replace(',', '.')
}

export function duplicateWorkshopOperationNumbers(operations: Array<{ rowNumber: number | null }>) {
	const seen = new Set<number>()
	const duplicates = new Set<number>()
	for (const operation of operations) {
		if (operation.rowNumber === null) continue
		if (seen.has(operation.rowNumber)) duplicates.add(operation.rowNumber)
		seen.add(operation.rowNumber)
	}
	return duplicates
}

export function parseWorkshopExcel(
	buffer: Buffer,
	catalog: Array<{ id: string; name: string }>,
	producedCatalog: Array<{ id: string; name: string }> = [],
) {
	const files = readZip(buffer)
	const sheets = workbookSheets(files)
	if (sheets.length !== EXPECTED_SHEETS.length || sheets.some((sheet, index) => sheet.name !== EXPECTED_SHEETS[index])) {
		throw new Error('Поддерживается шаблон с листами «Движение цеха» и «Расчёты»')
	}
	const sharedXml = files.get('xl/sharedStrings.xml') ?? ''
	const shared = [...sharedXml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((match) =>
		[...match[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((text) => decodeXml(text[1])).join(''),
	)
	const sheetXml = files.get(sheets[0].path)
	const calcXml = files.get(sheets[1].path)
	if (!sheetXml || !calcXml) throw new Error('Не удалось прочитать листы исходного шаблона')
	const rows = parseSheet(sheetXml, shared)
	const calcRows = parseSheet(calcXml, shared)
	if (calcRows.get(1)?.get(0)?.trim() !== 'Правила расчёта') throw new Error('Лист «Расчёты» не соответствует исходному шаблону')
	const headers = rows.get(3)
	if (!headers || headers.size !== EXPECTED_HEADERS.length || EXPECTED_HEADERS.some((header, index) => headers.get(index)?.trim() !== header)) {
		throw new Error('Заголовки таблицы не соответствуют шаблону Excel из 14 столбцов')
	}
	const catalogByName = new Map(catalog.map((product) => [product.name.trim().toLocaleLowerCase('ru-RU'), product]))
	const producedCatalogByName = new Map(producedCatalog.map((product) => [product.name.trim().toLocaleLowerCase('ru-RU'), product]))
	const operations: ImportedExcelOperation[] = []
	for (const [rowNumber, cells] of rows) {
		if (rowNumber < 4) continue
		const label = (cells.get(0) ?? '').trim()
		if (![...Array(14).keys()].some((column) => (cells.get(column) ?? '').trim())) continue
		if (/^(ИТОГО|Кол-во продукции)/i.test(label)) break
		const dateRaw = label
		const operationNumberRaw = (cells.get(1) ?? '').trim()
		const productName = (cells.get(2) ?? '').trim()
		const producedProductName = (cells.get(13) ?? '').trim()
		const issues: string[] = []
		const operationNumber = /^\d+$/.test(operationNumberRaw) ? Number(operationNumberRaw) : null
		if (!dateRaw) issues.push('Не указана дата операции')
		if (!operationNumber || !Number.isSafeInteger(operationNumber) || operationNumber < 1) issues.push('Номер операции должен быть целым положительным числом')
		if (!productName) issues.push('Не указана продукция')
		else if (!catalogByName.has(productName.toLocaleLowerCase('ru-RU'))) issues.push(`Продукция «${productName}» отсутствует в справочнике`)
		if (!producedProductName) issues.push('Не указана произведённая продукция')
		else if (!producedCatalogByName.has(producedProductName.toLocaleLowerCase('ru-RU'))) {
			issues.push(`Произведённая продукция «${producedProductName}» отсутствует в справочнике готовой продукции`)
		}
		const inputGross = weight(cells.get(3) ?? '', 'Грязный вход', issues)
		const tareWeight = weight(cells.get(4) ?? '', 'Рикша', issues)
		const inputNetIssues: string[] = []
		const massageNetIssues: string[] = []
		const excelInputNet = weight(cells.get(5) ?? '', 'Чистый вход из Excel', inputNetIssues)
		const injectorGross = weight(cells.get(6) ?? '', 'Грязный вес после инъектора', issues)
		const excelInjectorNet = weight(cells.get(7) ?? '', 'Чистый вес после инъектора из Excel', [])
		const massageGross = weight(cells.get(8) ?? '', 'Грязный вес после массажёра', issues)
		const excelMassageNet = weight(cells.get(9) ?? '', 'Чистый вес после массажёра из Excel', massageNetIssues)
		const excelInjectorGrowthPercent = referenceNumber(cells.get(10) ?? '')
		const excelMassageLossPercent = referenceNumber(cells.get(11) ?? '')
		const excelTotalGrowthPercent = referenceNumber(cells.get(12) ?? '')
		const isTongue = productName ? isTongueProductName(productName) : false
		let inputNet: string | null = null
		let massageNet: string | null = null
		let injectorNet: string | null = null
		if (isTongue) {
			inputNet = inputNetIssues.length === 0 ? excelInputNet : null
			massageNet = massageNetIssues.length === 0 ? excelMassageNet : null
			issues.push(...inputNetIssues, ...massageNetIssues)
			if (inputNet === null) issues.push('Для «Языка» не указан чистый вход в столбце «Вход: чистый вес, кг»')
			if (inputNet !== null && new Prisma.Decimal(inputNet).lte(0)) issues.push('Чистый вход должен быть больше нуля')
			if (massageNet !== null && new Prisma.Decimal(massageNet).lte(0)) issues.push('Чистый выход массажёра должен быть больше нуля')
		} else if (productName && inputGross !== null && tareWeight !== null && isValidWorkshopWeight(inputGross) && isValidWorkshopWeight(tareWeight)) {
			try {
				const calculation = calculateWorkshopRow({
					productId: 'excel-preview', productName, inputGross, tareWeight, injectorGross, massageGross,
				})
				inputNet = calculation.inputNet.toString()
				injectorNet = calculation.injectorNet?.toString() ?? null
				massageNet = calculation.massageNet?.toString() ?? null
			} catch (error) {
				issues.push(error instanceof Error ? error.message : 'Проверьте веса и рикшу')
			}
		} else {
			issues.push('Укажите грязный вход и рикшу для расчёта чистого входа')
		}
		operations.push({
			rowNumber: operationNumber, dateRaw, date: normalizeDate(dateRaw), productName,
			productId: catalogByName.get(productName.toLocaleLowerCase('ru-RU'))?.id ?? null,
			producedProductName,
			producedProductId: producedCatalogByName.get(producedProductName.toLocaleLowerCase('ru-RU'))?.id ?? null,
			inputGross, tareWeight, inputNet, injectorGross, massageGross, injectorNet, massageNet,
			excelInputNet, excelInjectorNet, excelMassageNet,
			excelInjectorGrowthPercent, excelMassageLossPercent, excelTotalGrowthPercent,
			issues,
		})
	}
	if (!operations.length) throw new Error('В файле не найдены строки операций')
	if (operations.length > 500) throw new Error('В одной карточке допускается не более 500 операций')
	const duplicates = duplicateWorkshopOperationNumbers(operations)
	for (const operation of operations) {
		if (operation.rowNumber !== null && duplicates.has(operation.rowNumber)) operation.issues.push(`Номер операции ${operation.rowNumber} повторяется в файле`)
	}
	const dates = new Set(operations.map((operation) => operation.dateRaw))
	if (dates.size > 1) throw new Error('В файле найдены разные даты. Создайте отдельный импорт для каждой даты')
	return {
		date: operations.every((operation) => operation.date && operation.date === operations[0].date) ? operations[0].date : null,
		dateRaw: operations[0].dateRaw,
		operations,
	}
}

export function assertWorkshopExcelFile(name: string, type: string, size: number) {
	if (!name.toLocaleLowerCase('en-US').endsWith('.xlsx')) throw new Error('Выберите файл .xlsx')
	if (type && type !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' && type !== 'application/octet-stream') {
		throw new Error('Файл должен быть в формате XLSX')
	}
	if (!Number.isInteger(size) || size < 1 || size > MAX_FILE_BYTES) throw new Error('Размер XLSX должен быть от 1 байта до 5 МБ')
}
