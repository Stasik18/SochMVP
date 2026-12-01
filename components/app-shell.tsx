import Link from 'next/link'
import { ClipboardList, History, LayoutDashboard, LogOut, PackagePlus } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'

export async function AppShell({
	children,
	active,
}: {
	children: React.ReactNode
	active: 'stock' | 'movement' | 'history'
}) {
	const user = await getCurrentUser()
	if (!user) redirect('/login')
	const links = [
		{ href: '/', label: 'Остатки', icon: LayoutDashboard, key: 'stock' },
		{ href: '/movement', label: 'Движение', icon: PackagePlus, key: 'movement' },
		{ href: '/history', label: 'История операций', icon: History, key: 'history' },
	]
	return (
		<div className="shell">
			<aside className="sidebar">
				<Link href="/" className="brand">
					<span className="brand-mark">S</span> Stock Manager
				</Link>
				<nav className="nav">
					{links.map((item) => (
						<Link key={item.key} href={item.href} className={active === item.key ? 'active' : ''}>
							<item.icon size={17} style={{ verticalAlign: '-3px', marginRight: 9 }} />
							{item.label}
						</Link>
					))}
				</nav>
				<div className="side-bottom">
					Внутренний складской учёт
					<br />
					MVP · версия 0.1
				</div>
			</aside>
			<main className="main">
				<div className="topbar">
					<div>
						<div className="eyebrow">Складская система</div>
					</div>
					<div className="user-chip">
						<span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
						{user.name}
						<form action="/api/auth/logout" method="post">
							<button
								aria-label="Выйти"
								title="Выйти"
								className="btn secondary"
								style={{ padding: 8, marginLeft: 5 }}
							>
								<LogOut size={15} />
							</button>
						</form>
					</div>
				</div>
				{children}
			</main>
		</div>
	)
}
