import { Prisma } from '@prisma/client'
import { isTongueProductName } from '@/lib/workshop-product-name'

export class WorkshopCalculationError extends Error {
	constructor(message: string) {
		super(message)
		this.name = 'WorkshopCalculationError'
	}
}

export type WorkshopRowInput = {
	productId: string
	productName: string
	inputGross?: Prisma.Decimal | string | null
	tareWeight?: Prisma.Decimal | string | null
	injectorGross?: Prisma.Decimal | string | null
	injectorNet?: Prisma.Decimal | string | null
	massageGross?: Prisma.Decimal | string | null
	inputNet?: Prisma.Decimal | string | null
	massageNet?: Prisma.Decimal | string | null
}

export type WorkshopRowResult = {
	inputGross: Prisma.Decimal | null
	tareWeight: Prisma.Decimal | null
	inputNet: Prisma.Decimal
	injectorGross: Prisma.Decimal | null
	injectorNet: Prisma.Decimal | null
	massageGross: Prisma.Decimal | null
	massageNet: Prisma.Decimal | null
	injectorGrowthPercent: Prisma.Decimal | null
	massageLossPercent: Prisma.Decimal | null
	totalGrowthPercent: Prisma.Decimal | null
}

export type WorkshopProductTotal = {
	productId: string
	productName: string
	inputGross: Prisma.Decimal | null
	tareWeight: Prisma.Decimal | null
	inputNet: Prisma.Decimal
	injectorGross: Prisma.Decimal | null
	injectorNet: Prisma.Decimal | null
	massageGross: Prisma.Decimal | null
	massageNet: Prisma.Decimal | null
	injectorGrowthPercent: Prisma.Decimal | null
	massageLossPercent: Prisma.Decimal | null
	totalGrowthPercent: Prisma.Decimal | null
}

const zero = new Prisma.Decimal(0)

function decimal(value: Prisma.Decimal | string | null | undefined, field: string) {
	if (value === null || value === undefined || value === '') {
		throw new WorkshopCalculationError(`Заполните поле «${field}»`)
	}
	try {
		const result = new Prisma.Decimal(value)
		if (!result.isFinite() || result.isNegative()) {
			throw new WorkshopCalculationError(`Поле «${field}» должно быть неотрицательным числом`)
		}
		return result
	} catch (error) {
		if (error instanceof WorkshopCalculationError) throw error
		throw new WorkshopCalculationError(`Поле «${field}» должно быть корректным числом`)
	}
}

function positive(value: Prisma.Decimal, field: string) {
	if (value.lte(0)) throw new WorkshopCalculationError(`Значение «${field}» должно быть больше нуля`)
}

function ratioPercent(numerator: Prisma.Decimal, denominator: Prisma.Decimal) {
	if (denominator.lte(0)) throw new WorkshopCalculationError('Нельзя рассчитать процент: знаменатель должен быть больше нуля')
	return numerator.div(denominator).minus(1).mul(100)
}

export function calculateWorkshopRow(row: WorkshopRowInput): WorkshopRowResult {
	if (!row.productName.trim()) throw new WorkshopCalculationError('Выберите продукцию цеха')
	const inputGross = row.inputGross == null ? null : decimal(row.inputGross, 'Грязный вход')
	const tareWeight = row.tareWeight == null ? null : decimal(row.tareWeight, 'Рикша')
	const injectorGross = row.injectorGross == null ? null : decimal(row.injectorGross, 'Грязный вес после инъектора')
	const massageGross = row.massageGross == null ? null : decimal(row.massageGross, 'Грязный вес после массажёра')
	const isTongue = isTongueProductName(row.productName)
	const cleanWeight = (gross: Prisma.Decimal | null, legacy: Prisma.Decimal | string | null | undefined, field: string) => {
		if (gross !== null) {
			if (tareWeight === null) throw new WorkshopCalculationError(`Укажите рикшу для расчёта поля «${field}»`)
			return gross.minus(tareWeight)
		}
		return legacy == null ? null : decimal(legacy, field)
	}
	const inputNet = cleanWeight(inputGross, row.inputNet, 'Чистый вход')
	if (inputNet === null) throw new WorkshopCalculationError('Укажите грязный вход и рикшу для расчёта чистого входа')
	const injectorNet = isTongue ? null : cleanWeight(injectorGross, row.injectorNet, 'Чистый вес после инъектора')
	const massageNet = cleanWeight(massageGross, row.massageNet, 'Чистый вес после массажёра')
	positive(inputNet, 'чистый вход')
	if (injectorNet !== null && injectorGross !== null) positive(injectorNet, 'чистый вес после инъектора')
	if (massageNet !== null && massageGross !== null) positive(massageNet, 'чистый вес после массажёра')
	if (injectorNet?.isNegative() || massageNet?.isNegative()) {
		throw new WorkshopCalculationError('Чистый вес этапа не может быть отрицательным')
	}
	return {
		inputGross, tareWeight, inputNet,
		injectorGross, injectorNet, massageGross, massageNet,
		injectorGrowthPercent: isTongue || injectorNet === null ? null : ratioPercent(injectorNet, inputNet),
		massageLossPercent: isTongue || injectorNet === null || massageNet === null
			? null : injectorNet.minus(massageNet).div(injectorNet).mul(100),
		totalGrowthPercent: massageNet === null ? null : ratioPercent(massageNet, inputNet),
	}
}

export function calculateWorkshopTotals(rows: WorkshopRowInput[]): WorkshopProductTotal[] {
	const groups = new Map<string, { first: WorkshopRowInput; results: WorkshopRowResult[] }>()
	for (const row of rows) {
		const result = calculateWorkshopRow(row)
		const existing = groups.get(row.productId)
		const group = existing ?? { first: row, results: [] }
		group.results.push(result)
		groups.set(row.productId, group)
	}

	return [...groups.values()].map(({ first, results }) => {
		const sum = (pick: (row: WorkshopRowResult) => Prisma.Decimal | null) => {
			const values = results.map(pick)
			return values.some((value) => value === null) ? null : values.reduce<Prisma.Decimal>((total, value) => total.plus(value!), zero)
		}
		const isTongue = isTongueProductName(first.productName)
		const inputGross = sum((row) => row.inputGross)
		const tareWeight = sum((row) => row.tareWeight)
		const inputNet = results.reduce((total, result) => total.plus(result.inputNet), zero)
		const injectorGross = isTongue ? null : sum((row) => row.injectorGross)
		const injectorNet = isTongue ? null : sum((row) => row.injectorNet)
		const massageGross = sum((row) => row.massageGross)
		const massageNet = sum((row) => row.massageNet)
		const totalGrowthPercent = massageNet === null ? null : ratioPercent(massageNet, inputNet)
		return {
			productId: first.productId,
			productName: first.productName,
			inputGross,
			tareWeight,
			inputNet,
			injectorGross,
			injectorNet,
			massageGross,
			massageNet,
			injectorGrowthPercent: injectorNet ? ratioPercent(injectorNet, inputNet) : null,
			massageLossPercent: injectorNet && massageNet ? injectorNet.minus(massageNet).div(injectorNet).mul(100) : null,
			totalGrowthPercent,
		}
	})
}

export function formatWorkshopWeight(value: Prisma.Decimal | null) {
	return value === null ? '—' : value.toFixed(2)
}

export function formatWorkshopPercent(value: Prisma.Decimal | null) {
	return value === null ? '—' : `${value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2)}%`
}
