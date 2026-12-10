import { handleMovementCancellation } from '@/lib/movement-cancellation-route'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	return handleMovementCancellation(request, params)
}
