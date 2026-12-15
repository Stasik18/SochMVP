import { deflateRawSync } from 'node:zlib'
import type { WorkshopDayView } from '@/lib/workshop-operations'
import { isTongueProductName } from '@/lib/workshop-product-name'

const HEADERS = [
	'Дата', '№', 'Наименование', 'Вход: грязный вес, кг', 'Вход: рикша, кг',
	'Вход: чистый вес, кг', 'После инъектора: грязный вес, кг', 'После инъектора: чистый вес, кг',
	'После массажёра: грязный вес, кг', 'После массажёра: чистый вес, кг',
	'Прирост после инъектора, %', 'Убыль после массажёра, %', 'Общий прирост после массажёра, %',
	'Произведённая продукция',
]

function xml(value: string) {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

function columnName(index: number) {
	let current = index + 1
	let result = ''
	while (current > 0) {
		const remainder = (current - 1) % 26
		result = String.fromCharCode(65 + remainder) + result
		current = Math.floor((current - 1) / 26)
	}
	return result
}

function textCell(ref: string, value: string | null, style: number) {
	if (value === null || value === '') return ''
	return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`
}

function numberCell(ref: string, value: string | null, style: number) {
	if (value === null || value === '') return ''
	const numeric = Number(value)
	return Number.isFinite(numeric) ? `<c r="${ref}" s="${style}"><v>${numeric}</v></c>` : ''
}

function formulaCell(ref: string, formula: string, value: string | null, style: number) {
	if (value === null || !Number.isFinite(Number(value))) return ''
	return `<c r="${ref}" s="${style}"><f>${formula}</f><v>${Number(value)}</v></c>`
}

function excelDate(date: string) {
	const [year, month, day] = date.split('-').map(Number)
	return (Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86_400_000
}

function dataRow(row: WorkshopDayView['rows'][number], date: string) {
	const number = row.rowNumber + 3
	const ref = (column: number) => `${columnName(column)}${number}`
	const values: string[] = []
	values.push(`<c r="A${number}" s="6"><v>${excelDate(date)}</v></c>`)
	values.push(numberCell(ref(1), String(row.rowNumber), 3))
	values.push(textCell(ref(2), row.productName, 3))
	values.push(numberCell(ref(3), row.inputGross, 3))
	values.push(numberCell(ref(4), row.tareWeight, 3))
	const isTongue = isTongueProductName(row.productName)
	if (isTongue) {
		values.push(numberCell(ref(5), row.calculated.inputNet, 3))
		values.push('', '')
		values.push(numberCell(ref(8), row.massageGross, 3))
		values.push(numberCell(ref(9), row.calculated.massageNet, 3))
		values.push('', '')
	} else {
		values.push(formulaCell(ref(5), `D${number}-E${number}`, row.calculated.inputNet, 3))
		values.push(numberCell(ref(6), row.injectorGross, 3))
		values.push(formulaCell(ref(7), `G${number}-E${number}`, row.calculated.injectorNet, 3))
		values.push(numberCell(ref(8), row.massageGross, 3))
		values.push(formulaCell(ref(9), `I${number}-E${number}`, row.calculated.massageNet, 3))
		values.push(formulaCell(ref(10), `IFERROR((H${number}/F${number}-1)*100,0)`, row.calculated.injectorGrowthPercent, 4))
		values.push(formulaCell(ref(11), `IFERROR((H${number}-J${number})/H${number}*100,0)`, row.calculated.massageLossPercent, 4))
	}
	values.push(formulaCell(ref(12), `IFERROR((J${number}/F${number}-1)*100,0)`, row.calculated.totalGrowthPercent, 4))
	values.push(textCell(ref(13), row.producedProductName, 3))
	return `<row r="${number}" ht="22" customHeight="1">${values.filter(Boolean).join('')}</row>`
}

function sheetOne(day: WorkshopDayView) {
	const lastRow = Math.max(3, ...day.rows.map((row) => row.rowNumber + 3))
	const cols = [12, 8, 25, 19, 15, 18, 22, 21, 22, 21, 19, 20, 23, 28]
	const colsXml = cols.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('')
	const title = `ЖУРНАЛ ДВИЖЕНИЯ В ЦЕХЕ — ${day.date}`
	const header = `<row r="3" ht="56" customHeight="1">${HEADERS.map((name, index) => textCell(`${columnName(index)}3`, name, 2)).join('')}</row>`
	const rows = day.rows.map((row) => dataRow(row, day.date)).join('')
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:N${lastRow}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>${colsXml}</cols><sheetData><row r="1" ht="32" customHeight="1">${textCell('A1', title, 1)}</row><row r="2" ht="8" customHeight="1"></row>${header}${rows}</sheetData><autoFilter ref="A3:N${lastRow}"/><mergeCells count="1"><mergeCell ref="A1:N1"/></mergeCells><pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/></worksheet>`
}

function sheetTwo() {
	const notes = [
		['Правила расчёта', ''],
		['Чистый вход', 'Грязный вход − вес рикши. Для «Языка» сохраняется введённое чистое значение.'],
		['Чистый вес после инъектора', 'Грязный вес после инъектора − тот же вес рикши.'],
		['Чистый вес после массажёра', 'Грязный вес после массажёра − тот же вес рикши. Для «Языка» сохраняется введённое значение.'],
		['Прирост после инъектора', '(Чистый вес после инъектора − чистый вход) / чистый вход × 100%.'],
		['Убыль после массажёра', '(Чистый вес после инъектора − чистый вес после массажёра) / чистый вес после инъектора × 100%.'],
		['Общий прирост после массажёра', '(Чистый вес после массажёра − чистый вход) / чистый вход × 100%.'],
		['Произведённая продукция', 'Указывается готовая продукция из справочника Product категории PRODUCTS. Поле не создаёт приход на склад.'],
	]
	const rows = notes.map((items, index) => `<row r="${index + 1}" ht="${index === 0 ? 30 : 42}" customHeight="1">${textCell(`A${index + 1}`, items[0], index === 0 ? 1 : 2)}${textCell(`B${index + 1}`, items[1], 3)}</row>`).join('')
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B${notes.length}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols><col min="1" max="1" width="36" customWidth="1"/><col min="2" max="2" width="100" customWidth="1"/></cols><sheetData>${rows}</sheetData><pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/></worksheet>`
}

const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="0.000"/><numFmt numFmtId="165" formatCode="0.00&quot;%&quot;"/></numFmts><fonts count="3"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF225C45"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD4DED8"/></left><right style="thin"><color rgb="FFD4DED8"/></right><top style="thin"><color rgb="FFD4DED8"/></top><bottom style="thin"><color rgb="FFD4DED8"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyAlignment="1" applyFill="1" applyFont="1" applyBorder="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyAlignment="1" applyFill="1" applyFont="1" applyBorder="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment vertical="center"/></xf><xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="14" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

const crcTable = (() => {
	const table = new Uint32Array(256)
	for (let index = 0; index < 256; index++) {
		let value = index
		for (let bit = 0; bit < 8; bit++) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1
		table[index] = value >>> 0
	}
	return table
})()

function crc32(data: Buffer) {
	let crc = 0xffffffff
	for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
	return (crc ^ 0xffffffff) >>> 0
}

function zip(entries: Array<{ name: string; content: string }>) {
	const localParts: Buffer[] = []
	const centralParts: Buffer[] = []
	let offset = 0
	for (const entry of entries) {
		const name = Buffer.from(entry.name, 'utf8')
		const raw = Buffer.from(entry.content, 'utf8')
		const compressed = deflateRawSync(raw)
		const crc = crc32(raw)
		const local = Buffer.alloc(30 + name.length)
		local.writeUInt32LE(0x04034b50, 0)
		local.writeUInt16LE(20, 4)
		local.writeUInt16LE(0x0800, 6)
		local.writeUInt16LE(8, 8)
		local.writeUInt32LE(crc, 14)
		local.writeUInt32LE(compressed.length, 18)
		local.writeUInt32LE(raw.length, 22)
		local.writeUInt16LE(name.length, 26)
		name.copy(local, 30)
		localParts.push(local, compressed)
		const central = Buffer.alloc(46 + name.length)
		central.writeUInt32LE(0x02014b50, 0)
		central.writeUInt16LE(0x031e, 4)
		central.writeUInt16LE(20, 6)
		central.writeUInt16LE(0x0800, 8)
		central.writeUInt16LE(8, 10)
		central.writeUInt32LE(crc, 16)
		central.writeUInt32LE(compressed.length, 20)
		central.writeUInt32LE(raw.length, 24)
		central.writeUInt16LE(name.length, 28)
		central.writeUInt32LE(0, 38)
		central.writeUInt32LE(offset, 42)
		name.copy(central, 46)
		centralParts.push(central)
		offset += local.length + compressed.length
	}
	const centralDirectory = Buffer.concat(centralParts)
	const end = Buffer.alloc(22)
	end.writeUInt32LE(0x06054b50, 0)
	end.writeUInt16LE(entries.length, 8)
	end.writeUInt16LE(entries.length, 10)
	end.writeUInt32LE(centralDirectory.length, 12)
	end.writeUInt32LE(offset, 16)
	return Buffer.concat([...localParts, centralDirectory, end])
}

export function exportWorkshopDayExcel(day: WorkshopDayView) {
	const files = [
		{ name: '[Content_Types].xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
		{ name: '_rels/.rels', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
		{ name: 'xl/workbook.xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Движение цеха" sheetId="1" r:id="rId1"/><sheet name="Расчёты" sheetId="2" r:id="rId2"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>` },
		{ name: 'xl/_rels/workbook.xml.rels', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
		{ name: 'xl/styles.xml', content: styles },
		{ name: 'xl/worksheets/sheet1.xml', content: sheetOne(day) },
		{ name: 'xl/worksheets/sheet2.xml', content: sheetTwo() },
	]
	return zip(files)
}
