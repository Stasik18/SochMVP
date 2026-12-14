import { LogOut } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { ResponsiveNavigation } from '@/components/responsive-navigation'

export async function AppShell({
	children,
	active,
}: {
	children: React.ReactNode
	active: 'stock' | 'movement' | 'history' | 'workshop'
}) {
	const user = await getCurrentUser()
	if (!user) redirect('/login')
	return (
		<div className="shell">
			<ResponsiveNavigation active={active} />
			<main className={`main${active === 'workshop' ? ' workshop-main' : ''}`}>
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
