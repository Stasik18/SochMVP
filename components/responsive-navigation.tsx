'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ClipboardList, History, LayoutDashboard, Menu, PackagePlus, X } from 'lucide-react'

const links = [
	{ href: '/', label: 'Остатки', icon: LayoutDashboard, key: 'stock' },
	{ href: '/movement', label: 'Движение', icon: PackagePlus, key: 'movement' },
	{ href: '/history', label: 'История операций', icon: History, key: 'history' },
	{ href: '/workshop', label: 'Движение внутри цеха', icon: ClipboardList, key: 'workshop' },
] as const

export function ResponsiveNavigation({ active }: { active: (typeof links)[number]['key'] }) {
	const pathname = usePathname()
	const [open, setOpen] = useState(false)
	const toggleRef = useRef<HTMLButtonElement>(null)
	const sidebarRef = useRef<HTMLElement>(null)

	function closeMenu() {
		setOpen(false)
		if (open) toggleRef.current?.focus()
	}

	useEffect(() => {
		setOpen(false)
	}, [pathname])

	useEffect(() => {
		if (!open) return
		const previousBodyOverflow = document.body.style.overflow
		const previousHtmlOverflow = document.documentElement.style.overflow
		document.body.style.overflow = 'hidden'
		document.documentElement.style.overflow = 'hidden'
		const firstLink = sidebarRef.current?.querySelector<HTMLAnchorElement>('.nav a')
		firstLink?.focus()

		function onKeyDown(event: KeyboardEvent) {
			if (event.key === 'Escape') {
				event.preventDefault()
				closeMenu()
				return
			}
			if (event.key !== 'Tab' || !sidebarRef.current) return
			const focusable = sidebarRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')
			if (!focusable.length) return
			const first = focusable[0]
			const last = focusable[focusable.length - 1]
			if (event.shiftKey && document.activeElement === first) {
				event.preventDefault()
				last.focus()
			} else if (!event.shiftKey && document.activeElement === last) {
				event.preventDefault()
				first.focus()
			}
		}

		document.addEventListener('keydown', onKeyDown)
		return () => {
			document.body.style.overflow = previousBodyOverflow
			document.documentElement.style.overflow = previousHtmlOverflow
			document.removeEventListener('keydown', onKeyDown)
		}
	}, [open])

	return (
		<>
			<div className="mobile-nav-bar">
				<Link href="/" className="brand mobile-brand" aria-label="Stock Manager — главная">
					<span className="brand-mark">S</span> Stock Manager
				</Link>
				<button
					ref={toggleRef}
					type="button"
					className="mobile-menu-button"
					aria-label={open ? 'Закрыть меню' : 'Открыть меню'}
					aria-expanded={open}
					aria-controls="primary-navigation"
					onClick={() => setOpen((current) => !current)}
				>
					{open ? <X size={21} aria-hidden="true" /> : <Menu size={21} aria-hidden="true" />}
				</button>
			</div>
			{open && <button className="mobile-nav-backdrop" type="button" aria-label="Закрыть меню" onClick={closeMenu} />}
			<aside
				id="primary-navigation"
				ref={sidebarRef}
				className={`sidebar${open ? ' sidebar-open' : ''}`}
				aria-label="Основная навигация"
				role={open ? 'dialog' : undefined}
				aria-modal={open ? true : undefined}
			>
				<div className="sidebar-brand-row">
					<Link href="/" className="brand" onClick={closeMenu}>
						<span className="brand-mark">S</span> Stock Manager
					</Link>
					<button className="sidebar-close-button" type="button" aria-label="Закрыть меню" onClick={closeMenu}>
						<X size={20} aria-hidden="true" />
					</button>
				</div>
				<nav className="nav" aria-label="Разделы">
					{links.map((item) => {
						const isActive = active === item.key
						return (
							<Link
								key={item.key}
								href={item.href}
								className={isActive ? 'active' : ''}
								aria-current={isActive ? 'page' : undefined}
								onClick={closeMenu}
							>
								<item.icon size={17} aria-hidden="true" />
								{item.label}
							</Link>
						)
					})}
				</nav>
				<div className="side-bottom">
					Внутренний складской учёт
					<br />
					MVP · версия 0.1
				</div>
			</aside>
		</>
	)
}
