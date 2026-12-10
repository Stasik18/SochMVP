import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

const commentSchema = z.object({
	comment: z.string().max(500).nullable(),
})

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const user = await getCurrentUser()
	if (!user || user.role !== 'ADMIN') {
		return NextResponse.json({ error: 'Нет доступа' }, { status: 403 })
	}

	const parsed = commentSchema.safeParse(await request.json().catch(() => null))
	if (!parsed.success) {
		return NextResponse.json({ error: 'Комментарий должен содержать не более 500 символов' }, { status: 400 })
	}

	const { id } = await params
	const movement = await prisma.movement.findUnique({
		where: { id },
		select: {
			id: true,
			correctionAsReversal: { select: { id: true } },
			correctionAsOriginal: { select: { action: true } },
		},
	})
	if (!movement) return NextResponse.json({ error: 'Операция не найдена' }, { status: 404 })
	if (movement.correctionAsReversal) {
		return NextResponse.json({ error: 'Системный комментарий корректировки нельзя изменить' }, { status: 409 })
	}
	if (movement.correctionAsOriginal?.action === 'CANCEL') {
		return NextResponse.json({ error: 'Комментарий отменённой операции нельзя изменить' }, { status: 409 })
	}

	const updatedMovement = await prisma.movement.update({
		where: { id },
		data: { comment: parsed.data.comment?.trim() || null },
		select: { id: true, comment: true },
	})

	return NextResponse.json({ movement: updatedMovement })
}
