'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'

export function MovementCommentEditor({
	movementId,
	comment,
	isAdmin,
	isSystemComment = false,
	readOnly = false,
}: {
	movementId: string
	comment: string | null
	isAdmin: boolean
	isSystemComment?: boolean
	readOnly?: boolean
}) {
	const router = useRouter()
	const [currentComment, setCurrentComment] = useState(comment?.trim() ?? '')
	const [draft, setDraft] = useState(comment?.trim() ?? '')
	const [editing, setEditing] = useState(false)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')

	useEffect(() => {
		const nextComment = comment?.trim() ?? ''
		setCurrentComment(nextComment)
		setDraft(nextComment)
	}, [comment])

	async function saveComment(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (busy) return
		setBusy(true)
		setError('')
		try {
			const response = await fetch(`/api/movements/${movementId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ comment: draft }),
			})
			const data = await response.json().catch(() => null)
			if (!response.ok) {
				setError(data?.error || 'Не удалось сохранить комментарий')
				return
			}
			const savedComment = typeof data?.movement?.comment === 'string' ? data.movement.comment : ''
			setCurrentComment(savedComment)
			setDraft(savedComment)
			setEditing(false)
			router.refresh()
		} catch {
			setError('Не удалось сохранить комментарий')
		} finally {
			setBusy(false)
		}
	}

	if (readOnly || !editing) {
		if (!currentComment && !isAdmin) return null

		return (
			<div className="history-comment">
				{currentComment && <p className="history-comment-text">{currentComment}</p>}
				{isAdmin && !isSystemComment && !readOnly && (
					<button className="history-comment-action" type="button" onClick={() => setEditing(true)}>
						{currentComment ? 'Изменить' : 'Добавить'}
					</button>
				)}
			</div>
		)
	}

	return (
		<form className="history-comment-editor" onSubmit={saveComment}>
			<textarea
				aria-label="Комментарий к операции"
				maxLength={500}
				rows={3}
				value={draft}
				onChange={(event) => setDraft(event.target.value)}
				disabled={busy}
			/>
			<div className="history-comment-controls">
				<button className="history-comment-action" type="submit" disabled={busy}>
					{busy ? 'Сохранение…' : 'Сохранить'}
				</button>
				<button
					className="history-comment-action secondary"
					type="button"
					disabled={busy}
					onClick={() => {
						setDraft(currentComment)
						setError('')
						setEditing(false)
					}}
				>
					Отмена
				</button>
			</div>
			{error && <p className="history-comment-error" role="alert">{error}</p>}
		</form>
	)
}
