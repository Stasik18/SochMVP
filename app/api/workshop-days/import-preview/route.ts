import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { noWorkshopAccess } from '@/lib/workshop-api'
import { prisma } from '@/lib/prisma'
import { assertWorkshopExcelFile, parseWorkshopExcel } from '@/lib/workshop-excel-import'

export const runtime = 'nodejs'

const MAX_MULTIPART_BYTES = 5.5 * 1024 * 1024

async function readBoundedBody(request: Request) {
	if (!request.body) return Buffer.alloc(0)
	const reader = request.body.getReader()
	const chunks: Buffer[] = []
	let total = 0
	while (true) {
		const { done, value } = await reader.read()
		if (done) break
		total += value.byteLength
		if (total > MAX_MULTIPART_BYTES) {
			await reader.cancel()
			return null
		}
		chunks.push(Buffer.from(value))
	}
	return Buffer.concat(chunks, total)
}

export async function POST(request: Request) {
	const user = await getCurrentUser()
	if (!user || user.role === 'VIEWER') return noWorkshopAccess(user)
	const contentLength = Number(request.headers.get('content-length') ?? 0)
	if (contentLength > MAX_MULTIPART_BYTES) return NextResponse.json({ error: 'Размер файла не должен превышать 5 МБ' }, { status: 413 })
	try {
		const body = await readBoundedBody(request)
		if (!body) return NextResponse.json({ error: 'Размер файла не должен превышать 5 МБ' }, { status: 413 })
		const boundedRequest = new Request(request.url, { method: 'POST', headers: request.headers, body })
		const form = await boundedRequest.formData()
		const file = form.get('file')
		if (!(file instanceof File)) return NextResponse.json({ error: 'Выберите файл Excel' }, { status: 400 })
		assertWorkshopExcelFile(file.name, file.type, file.size)
		const catalog = await prisma.product.findMany({
			where: { isActive: true, category: 'RAW_MATERIAL' },
			select: { id: true, name: true },
			orderBy: { name: 'asc' },
		})
		const producedCatalog = await prisma.product.findMany({
			where: { isActive: true, category: 'PRODUCTS' },
			select: { id: true, name: true },
			orderBy: { name: 'asc' },
		})
		const result = parseWorkshopExcel(Buffer.from(await file.arrayBuffer()), catalog, producedCatalog)
		return NextResponse.json({ ...result, products: catalog, producedProducts: producedCatalog })
	} catch (error) {
		return NextResponse.json({ error: error instanceof Error ? error.message : 'Не удалось прочитать Excel-файл' }, { status: 400 })
	}
}
