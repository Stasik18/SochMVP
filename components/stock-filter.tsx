'use client'

import { useRouter } from 'next/navigation'

type StockFilterOption = { value: string; label: string }

export function StockFilter({
	value,
	options,
}: {
	value: string
	options: readonly StockFilterOption[]
}) {
	const router = useRouter()

	return (
		<div className="stock-filter">
			<div className="field">
				<label htmlFor="stock-filter">Фильтр по остаткам</label>
				<select
					id="stock-filter"
					value={value}
					onChange={(event) => {
						const nextValue = event.target.value
						router.push(`/?filter=${encodeURIComponent(nextValue)}`, { scroll: false })
					}}
				>
					{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
				</select>
			</div>
		</div>
	)
}
