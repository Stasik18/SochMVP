import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

async function main() {
	const passwordHash = await bcrypt.hash('ChangeMe123!', 12)
	await prisma.user.upsert({
		where: { username: 'admin' },
		update: { passwordHash },
		create: { name: 'Администратор', username: 'admin', passwordHash, role: 'ADMIN' },
	})
	const warehouseUsers = [
		{ name: 'Алексей', username: 'alexey', password: 'Aleksey-Stock-26!Q7m' },
		{ name: 'Стас', username: 'stas', password: 'Stas-Stock-26!R4p' },
	]
	for (const user of warehouseUsers) {
		const warehousePasswordHash = await bcrypt.hash(user.password, 12)
		await prisma.user.upsert({
			where: { username: user.username },
			update: { passwordHash: warehousePasswordHash, name: user.name, role: 'STOREKEEPER' },
			create: {
				name: user.name,
				username: user.username,
				passwordHash: warehousePasswordHash,
				role: 'STOREKEEPER',
			},
		})
	}
	const samples = [
		{ name: 'Коробка 5 кг', category: 'PACKAGING' as const, unit: 'PCS' as const },
		{ name: 'Плёнка', category: 'PACKAGING' as const, unit: 'KG' as const },
		{ name: 'Паприка', category: 'SPICES' as const, unit: 'KG' as const },
		{ name: 'Чеснок', category: 'SPICES' as const, unit: 'KG' as const },
		{ name: 'Свинина по-деревенски', category: 'PRODUCTS' as const, unit: 'KG' as const },
	]
	for (const product of samples) {
		await prisma.product.upsert({
			where: { name_category: { name: product.name, category: product.category } },
			update: {},
			create: product,
		})
	}
}

main().finally(() => prisma.$disconnect())
