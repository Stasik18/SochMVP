import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { createMovementCancellation } from '@/lib/movement-cancellation'
import { getMovementTransactionFailure, MovementOperationError } from '@/lib/movement-operations'

const cancellationSchema = z.object({
	reason: z.string().trim().min(1, 'Укажите причину').max(1000),
}).strict()

export async function handleMovementCancellation(
	request: Request,
	params: Promise<{ id: string }>,
	dependencies: { getCurrentUser: typeof getCurrentUser; createMovementCancellation: typeof createMovementCancellation } = {
		getCurrentUser,
		createMovementCancellation,
	},
) {
	const user = await dependencies.getCurrentUser()
	if (!user || user.role !== 'ADMIN') return NextResponse.json({ error: 'Нет доступа' }, { status: 403 })

	const body = await request.json().catch(() => null)
	const parsed = cancellationSchema.safeParse(body)
	if (!parsed.success) return NextResponse.json({ error: 'Укажите обязательную причину отмены' }, { status: 400 })

	const { id } = await params
	try {
		const cancellation = await dependencies.createMovementCancellation({
			movementId: id,
			adminId: user.id,
			reason: parsed.data.reason,
		})
		return NextResponse.json({ cancellation }, { status: 201 })
	} catch (error) {
		if (error instanceof MovementOperationError) return NextResponse.json({ error: error.message }, { status: error.status })
		const failure = getMovementTransactionFailure(error)
		return NextResponse.json({ error: failure.message }, { status: failure.status })
	}
}
