import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { assertWorkshopExcelFile, duplicateWorkshopOperationNumbers, parseWorkshopExcel } from '../lib/workshop-excel-import'
import { validateWorkshopImportRows } from '../lib/workshop-import-validation'
import { parseWorkshopRowInput } from '../lib/workshop-operations'

const template = readFileSync('reference/Референс_движение_цеха_11-12_новая_структура.xlsx')
const catalog = [
	{ id: 'ham', name: 'Окорок (лопатка)' },
	{ id: 'tongue', name: 'Язык' },
]

test('reads all 13 columns from the new reference workbook and ignores totals', () => {
	const result = parseWorkshopExcel(template, catalog)
	assert.equal(result.operations.length, 21)
	assert.equal(result.dateRaw, '11.12')
	assert.equal(result.date, null)
	assert.deepEqual(result.operations[0], {
		rowNumber: 1, dateRaw: '11.12', date: null, productName: 'Окорок (лопатка)',
		inputGross: '148', tareWeight: '40', inputNet: '108', injectorGross: '208', massageGross: '193',
		injectorNet: '168', massageNet: '153', excelInputNet: '108', excelInjectorNet: '168', excelMassageNet: '153',
		excelInjectorGrowthPercent: '55.5555555555556', excelMassageLossPercent: '8.92857142857143',
		excelTotalGrowthPercent: '41.6666666666667', issues: [], productId: 'ham',
	})
	const tongue = result.operations.at(-1)!
	assert.equal(tongue.productName, 'Язык')
	assert.equal(tongue.inputNet, '769')
	assert.equal(tongue.injectorGross, null)
	assert.equal(tongue.excelMassageNet, '842')
	assert.equal(tongue.massageNet, '842')
	assert.deepEqual(tongue.issues, [])
})

test('maps preview rows into the same server-calculated values used for a DRAFT', () => {
	const result = parseWorkshopExcel(template, catalog)
	const previewRows = result.operations.map((operation) => {
		return {
			rowNumber: String(operation.rowNumber), dateRaw: operation.dateRaw,
			productName: operation.productName, productId: operation.productId ?? '',
			inputGross: operation.inputGross ?? '', tareWeight: operation.tareWeight ?? '',
			inputNet: operation.inputNet ?? '', injectorGross: operation.injectorGross ?? '',
			massageGross: operation.massageGross ?? '', massageNet: operation.massageNet ?? '',
			excelInputNet: operation.excelInputNet, excelInjectorNet: operation.excelInjectorNet,
			excelMassageNet: operation.excelMassageNet,
			excelInjectorGrowthPercent: operation.excelInjectorGrowthPercent,
			excelMassageLossPercent: operation.excelMassageLossPercent,
			excelTotalGrowthPercent: operation.excelTotalGrowthPercent,
			serverIssues: operation.issues,
		}
	})
	assert.ok(validateWorkshopImportRows(previewRows, catalog, '2026-12-11').every((issues) => issues.length === 0))

	const ordinary = result.operations[0]
	const ordinaryDraftValues = parseWorkshopRowInput({
		inputGross: ordinary.inputGross, tareWeight: ordinary.tareWeight,
		injectorGross: ordinary.injectorGross, massageGross: ordinary.massageGross,
	}, { id: 'ham', name: 'Окорок (лопатка)' })
	assert.equal(ordinaryDraftValues.inputNet.toString(), '108')
	assert.equal(ordinaryDraftValues.injectorNet?.toString(), '168')
	assert.equal(ordinaryDraftValues.massageNet?.toString(), '153')

	const tongue = result.operations.at(-1)!
	const tongueDraftValues = parseWorkshopRowInput({ inputNet: tongue.inputNet, massageNet: tongue.massageNet }, { id: 'tongue', name: 'Язык' })
	assert.equal(tongueDraftValues.inputNet.toString(), '769')
	assert.equal(tongueDraftValues.massageNet?.toString(), '842')

	for (const operation of result.operations) {
		const product = catalog.find((item) => item.name === operation.productName)!
		const row = product.name === 'Язык'
			? parseWorkshopRowInput({ inputNet: operation.inputNet, massageNet: operation.massageNet }, product)
			: parseWorkshopRowInput({
				inputGross: operation.inputGross, tareWeight: operation.tareWeight,
				injectorGross: operation.injectorGross, massageGross: operation.massageGross,
			}, product)
		assert.ok(row.inputNet.greaterThan(0), `operation ${operation.rowNumber} has a positive clean input`)
	}
})

test('preserves empty stage cells as null and does not turn them into zero', () => {
	const result = parseWorkshopExcel(template, catalog)
	const tongue = result.operations.find((operation) => operation.rowNumber === 19)!
	assert.equal(tongue.inputGross, null)
	assert.equal(tongue.tareWeight, null)
	assert.equal(tongue.injectorGross, null)
	assert.equal(tongue.injectorNet, null)
	assert.equal(tongue.massageGross, null)
	assert.equal(tongue.inputNet, '808')
	assert.equal(tongue.massageNet, '832')
})

test('reports product names that are missing from the catalog', () => {
	const result = parseWorkshopExcel(template, catalog.slice(1))
	assert.ok(result.operations[0].issues.some((issue) => issue.includes('отсутствует в справочнике')))
})

test('detects repeated operation numbers in the same card', () => {
	assert.deepEqual([...duplicateWorkshopOperationNumbers([{ rowNumber: 1 }, { rowNumber: 2 }, { rowNumber: 1 }])], [1])
})

test('rejects non-xlsx formats and oversized files', () => {
	assert.throws(() => assertWorkshopExcelFile('report.xls', '', 100))
	assert.throws(() => assertWorkshopExcelFile('report.xlsx', '', 6 * 1024 * 1024))
	assert.doesNotThrow(() => assertWorkshopExcelFile('report.xlsx', 'application/octet-stream', 100))
})

test('rejects a workbook that does not match the approved sheet structure', () => {
	const invalid = Buffer.from('not a workbook')
	assert.throws(() => parseWorkshopExcel(invalid, catalog), /корректной книгой XLSX/)
})

test('keeps server preview errors visible and blocks until the reported issue is fixed', () => {
	const result = parseWorkshopExcel(template, catalog.slice(1))
	const imported = result.operations[0]
	const row = {
		rowNumber: String(imported.rowNumber), dateRaw: imported.dateRaw, productName: imported.productName,
		productId: imported.productId ?? '', inputGross: imported.inputGross ?? '', tareWeight: imported.tareWeight ?? '',
		inputNet: imported.inputNet ?? '', injectorGross: imported.injectorGross ?? '', massageGross: imported.massageGross ?? '', massageNet: imported.massageNet ?? '',
		excelInputNet: imported.excelInputNet, excelInjectorNet: imported.excelInjectorNet, excelMassageNet: imported.excelMassageNet,
		excelInjectorGrowthPercent: imported.excelInjectorGrowthPercent, excelMassageLossPercent: imported.excelMassageLossPercent,
		excelTotalGrowthPercent: imported.excelTotalGrowthPercent,
		serverIssues: imported.issues,
	}
	const issuesBefore = validateWorkshopImportRows([row], catalog.slice(1), '2026-12-10')[0]
	assert.ok(issuesBefore.some((issue) => issue.includes('Окорок (лопатка)') && issue.includes('справочнике')))
	assert.ok(issuesBefore.length > 0)
	const fixed = { ...row, productName: 'Окорок (лопатка)', productId: 'ham' }
	const issuesAfter = validateWorkshopImportRows([fixed], catalog, '2026-12-10')[0]
	assert.equal(issuesAfter.some((issue) => issue.includes('справочнике')), false)
	assert.equal(issuesAfter.length, 0)
})

test('uses the exact gross minus tare comparison in preview validation and avoids duplicate messages', () => {
	const row = {
		rowNumber: '1', dateRaw: '10.12', productName: 'Окорок', productId: 'ham',
		inputGross: '100', tareWeight: '20', inputNet: '80', injectorGross: '', massageGross: '', massageNet: '',
		excelInputNet: '79', excelInjectorNet: null, excelMassageNet: null,
		excelInjectorGrowthPercent: null, excelMassageLossPercent: null, excelTotalGrowthPercent: null, serverIssues: [],
	}
	const issues = validateWorkshopImportRows([row], [{ id: 'ham', name: 'Окорок' }], '2026-12-10')[0]
	assert.deepEqual(issues, [])
	assert.equal(row.excelInputNet, '79', 'Excel clean value is informational and is not submitted')
})

test('requires source gross input and tare even when the template contains clean weights', () => {
	const row = {
		rowNumber: '1', dateRaw: '10.12', productName: 'Окорок', productId: 'ham',
		inputGross: '', tareWeight: '', inputNet: '80', injectorGross: '', massageGross: '', massageNet: '85',
		excelInputNet: '80', excelInjectorNet: '90', excelMassageNet: '85',
		excelInjectorGrowthPercent: null, excelMassageLossPercent: null, excelTotalGrowthPercent: null, serverIssues: [],
	}
	assert.ok(validateWorkshopImportRows([row], [{ id: 'ham', name: 'Окорок' }], '2026-12-10')[0].some((issue) => issue.includes('грязный вход и рикшу')))
})
