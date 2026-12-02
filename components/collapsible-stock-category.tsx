'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'

export function CollapsibleStockCategory({
	category,
	label,
	count,
	action,
	children,
}: {
	category: string
	label: string
	count: number
	action: React.ReactNode
	children: React.ReactNode
}) {
	const [expanded, setExpanded] = useState(true)
	const contentId = `stock-category-${category}`

	return (
		<section className="panel" key={category}>
			<div className="panel-head">
				<button
					type="button"
					className="stock-category-toggle"
					aria-expanded={expanded}
					aria-controls={contentId}
					onClick={() => setExpanded((current) => !current)}
				>
					<span>
						<span className="section-label"><span className="dot" />{label}</span>
						<span className="panel-sub">{count} товарных позиций</span>
					</span>
					<ChevronDown className={`stock-category-chevron${expanded ? ' expanded' : ''}`} size={18} aria-hidden="true" />
				</button>
				{action}
			</div>
			<div id={contentId} hidden={!expanded}>
				{children}
			</div>
		</section>
	)
}
