'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'

export default function LoginForm() {
	const router = useRouter()
	const [username, setUsername] = useState('')
	const [password, setPassword] = useState('')
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)
	async function submit(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault()
		setBusy(true)
		setError('')
		const r = await fetch('/api/auth/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ username, password }),
		})
		const d = await r.json()
		if (!r.ok) {
			setError(d.error || 'Ошибка входа')
			setBusy(false)
			return
		}
		router.push('/')
		router.refresh()
	}
	return (
		<form onSubmit={submit}>
			<div className="field" style={{ marginBottom: 15 }}>
				<label>Логин</label>
				<input
					value={username}
					onChange={(e) => setUsername(e.target.value)}
					autoComplete="username"
					required
				/>
			</div>
			<div className="field">
				<label>Пароль</label>
				<input
					type="password"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					autoComplete="current-password"
					required
				/>
			</div>
			{error && (
				<div className="error" style={{ marginTop: 14 }}>
					{error}
				</div>
			)}
			<button className="btn" style={{ width: '100%', marginTop: 22 }} disabled={busy}>
				{busy ? 'Вхожу...' : 'Войти'}
			</button>
		</form>
	)
}
