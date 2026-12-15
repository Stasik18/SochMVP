import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Prisma } from '@prisma/client'
import { calculateWorkshopRow, calculateWorkshopTotals, WorkshopCalculationError } from '../lib/workshop-calculations'
import { assertWorkshopEditor, matchesWorkshopRowRequest, parseWorkshopRowInput, workshopRowProductName, WorkshopOperationError } from '../lib/workshop-operations'
import { isTongueProductName, workshopRenameChangesCalculation } from '../lib/workshop-product-name'

const standard = {
	productId: 'korbanat', productName: 'Корбанат (Филей)',
	inputGross: '133', tareWeight: '40', injectorGross: '195', massageGross: '179',
}

test('selects the language formula only for the catalog name Язык', () => {
	assert.equal(isTongueProductName('Язык'), true)
	assert.equal(isTongueProductName('Окорок'), false)
	assert.equal(isTongueProductName('Язык свиной'), false)
})

test('renaming a catalog product cannot silently change the production calculation type', () => {
	assert.equal(workshopRenameChangesCalculation('Язык', 'Язык свиной'), true)
	assert.equal(workshopRenameChangesCalculation('Окорок', 'Окорок охлаждённый'), false)
	assert.equal(workshopRenameChangesCalculation('Окорок', 'Язык'), true)
})

test('workshop rows show the current catalog name and preserve unmatched legacy names', () => {
	assert.equal(workshopRowProductName({ product: { name: 'Окорок новый' }, legacyProduct: null }), 'Окорок новый')
	assert.equal(workshopRowProductName({ product: null, legacyProduct: { name: 'Старая продукция' } }), 'Старая продукция')
})

test('calculates all clean weights from dirty weights and one tare using Decimal', () => {
	const result = calculateWorkshopRow(standard)
	assert.equal(result.inputNet.toString(), '93')
	assert.equal(result.injectorNet?.toString(), '155')
	assert.equal(result.massageNet?.toString(), '139')
	assert.equal(result.injectorGrowthPercent?.toDecimalPlaces(2).toFixed(2), '66.67')
	assert.equal(result.massageLossPercent?.toDecimalPlaces(2).toFixed(2), '10.32')
	assert.equal(result.totalGrowthPercent?.toDecimalPlaces(2).toFixed(2), '49.46')
})

test('calculates language input and massage output with the same tare, without injector metrics', () => {
	const result = calculateWorkshopRow({
		productId: 'tongue', productName: 'Язык', inputGross: '80', tareWeight: '20', massageGross: '110',
	})
	assert.equal(result.inputNet.toString(), '60')
	assert.equal(result.injectorNet, null)
	assert.equal(result.massageNet?.toString(), '90')
	assert.equal(result.injectorGrowthPercent, null)
	assert.equal(result.totalGrowthPercent?.toDecimalPlaces(2).toFixed(2), '50.00')
})

test('calculates group percentages from summed weights and includes dirty-weight totals', () => {
	const total = calculateWorkshopTotals([
		standard,
		{ ...standard, inputGross: '115', injectorGross: '171', massageGross: '158' },
	])[0]
	assert.equal(total.inputGross?.toString(), '248')
	assert.equal(total.tareWeight?.toString(), '80')
	assert.equal(total.inputNet.toString(), '168')
	assert.equal(total.injectorGross?.toString(), '366')
	assert.equal(total.injectorNet?.toString(), '286')
	assert.equal(total.massageGross?.toString(), '337')
	assert.equal(total.massageNet?.toString(), '257')
	assert.equal(total.injectorGrowthPercent?.toDecimalPlaces(2).toFixed(2), '70.24')
})

test('keeps percentages separated by product', () => {
	const totals = calculateWorkshopTotals([standard, { ...standard, productId: 'ham', productName: 'Окорок' }])
	assert.equal(totals.length, 2)
	assert.deepEqual(new Set(totals.map((total) => total.productId)), new Set(['korbanat', 'ham']))
})

test('keeps absent optional stage weights as null', () => {
	const row = parseWorkshopRowInput({ inputGross: '100', tareWeight: '20' }, { id: 'ham', name: 'Окорок' })
	assert.equal(row.inputNet.toString(), '80')
	assert.equal(row.injectorGross, null)
	assert.equal(row.injectorNet, null)
	assert.equal(row.massageGross, null)
	assert.equal(row.massageNet, null)
	const result = calculateWorkshopRow({ ...row, productName: 'Окорок' })
	assert.equal(result.totalGrowthPercent, null)
})

test('server ignores client-supplied clean values and derives them from raw weights', () => {
	const row = parseWorkshopRowInput({
		inputGross: '133', tareWeight: '40', injectorGross: '195', massageGross: '179',
		inputNet: '1', injectorNet: '2', massageNet: '3',
	}, { id: 'ham', name: 'Окорок' })
	assert.equal(row.inputNet.toString(), '93')
	assert.equal(row.injectorNet?.toString(), '155')
	assert.equal(row.massageNet?.toString(), '139')
})

test('requires dirty input and tare for new rows, including language', () => {
	assert.throws(() => parseWorkshopRowInput({}, { id: 'ham', name: 'Окорок' }), /грязный вход и рикшу/i)
	assert.throws(() => parseWorkshopRowInput({ inputGross: '100' }, { id: 'ham', name: 'Окорок' }), /грязный вход и рикшу/i)
	assert.throws(() => parseWorkshopRowInput({ tareWeight: '20' }, { id: 'ham', name: 'Окорок' }), /грязный вход и рикшу/i)
	const tongue = parseWorkshopRowInput({ inputGross: '80', tareWeight: '20', massageGross: '95' }, { id: 'tongue', name: 'Язык' })
	assert.equal(tongue.inputNet.toString(), '60')
	assert.equal(tongue.massageNet?.toString(), '75')
})

test('requires tare for a dirty stage weight and preserves empty outputs', () => {
	const legacy = { inputNet: new Prisma.Decimal(80), injectorGross: null, injectorNet: null, massageNet: null }
	assert.throws(() => parseWorkshopRowInput({ injectorGross: '110' }, { id: 'ham', name: 'Окорок' }, legacy), /рикшу/i)
	assert.throws(() => parseWorkshopRowInput({ massageGross: '110' }, { id: 'ham', name: 'Окорок' }, legacy), /рикшу/i)
	const row = parseWorkshopRowInput({ inputGross: '100', tareWeight: '20', injectorGross: '', massageGross: '' }, { id: 'ham', name: 'Окорок' })
	assert.equal(row.injectorNet, null)
	assert.equal(row.massageNet, null)
})

test('rejects zero or negative clean results and negative raw weights', () => {
	assert.throws(() => parseWorkshopRowInput({ inputGross: '20', tareWeight: '20' }, { id: 'ham', name: 'Окорок' }), /больше нуля/i)
	assert.throws(() => parseWorkshopRowInput({ inputGross: '19', tareWeight: '20' }, { id: 'ham', name: 'Окорок' }), /больше нуля/i)
	assert.throws(() => parseWorkshopRowInput({ inputGross: '100', tareWeight: '20', injectorGross: '20' }, { id: 'ham', name: 'Окорок' }), /больше нуля/i)
	assert.throws(() => parseWorkshopRowInput({ inputGross: '100', tareWeight: '20', massageGross: '20' }, { id: 'ham', name: 'Окорок' }), /больше нуля/i)
	assert.throws(() => parseWorkshopRowInput({ inputGross: '-1', tareWeight: '0' }, { id: 'ham', name: 'Окорок' }), /неотрицательное число/i)
})

test('preserves legacy clean values when editing a historical row without dirty values', () => {
	const old = { inputNet: new Prisma.Decimal(50), injectorNet: null, massageNet: new Prisma.Decimal(55) }
	const row = parseWorkshopRowInput({}, { id: 'tongue', name: 'Язык' }, { ...old, injectorGross: null })
	assert.equal(row.inputNet.toString(), '50')
	assert.equal(row.massageNet?.toString(), '55')
})

test('allows editors only for drafts and ADMIN for confirmed revisions', () => {
	assert.doesNotThrow(() => assertWorkshopEditor('DRAFT', 'STOREKEEPER'))
	assert.doesNotThrow(() => assertWorkshopEditor('CONFIRMED', 'ADMIN'))
	assert.throws(() => assertWorkshopEditor('DRAFT', 'VIEWER'), WorkshopOperationError)
	assert.throws(() => assertWorkshopEditor('CONFIRMED', 'STOREKEEPER'), WorkshopOperationError)
	assert.throws(() => assertWorkshopEditor('CANCELLED', 'ADMIN'), /нельзя изменять/)
})

test('idempotency comparison accepts the same decimals and rejects changed values', () => {
	const stored = {
		productId: 'korbanat', producedProductId: 'ready-product', inputGross: new Prisma.Decimal('133'), tareWeight: new Prisma.Decimal('40'),
		injectorGross: new Prisma.Decimal('195'), inputNet: new Prisma.Decimal('93'),
		massageGross: new Prisma.Decimal('179'), injectorNet: new Prisma.Decimal('155'), massageNet: new Prisma.Decimal('139'),
	}
	const same = { ...stored, inputGross: new Prisma.Decimal('133.000'), tareWeight: new Prisma.Decimal('40.000') }
	assert.equal(matchesWorkshopRowRequest(stored, same), true)
	assert.equal(matchesWorkshopRowRequest(stored, { ...same, massageGross: new Prisma.Decimal('180') }), false)
	assert.equal(matchesWorkshopRowRequest(stored, { ...same, productId: 'different' }), false)
	assert.equal(matchesWorkshopRowRequest(stored, { ...same, producedProductId: 'different-product' }), false)
})
