import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { UNKNOWN_BATCH } from "@/lib/format";

const schema = z.object({
  type: z.enum(["INCOME","EXPENSE"]),
  productId: z.string().min(1),
  quantity: z.coerce.number().positive().max(100000000),
  batch: z.string().max(80).optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  comment: z.string().max(500).optional().nullable()
});

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role === "VIEWER") return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Проверь заполнение формы" }, { status: 400 });
  const data = parsed.data;
  const product = await prisma.product.findUnique({ where: { id: data.productId } });
  if (!product || !product.isActive) return NextResponse.json({ error: "Товар не найден" }, { status: 404 });
  const batch = data.batch?.trim() || (data.type === "EXPENSE" ? UNKNOWN_BATCH : null);
  if (data.type === "EXPENSE") {
    if (batch && batch !== UNKNOWN_BATCH) {
      const receivedBatch = await prisma.movement.findFirst({
        where: { productId: data.productId, type: "INCOME", batch },
        select: { id: true },
      });
      if (!receivedBatch) return NextResponse.json({ error: "Выберите партию из списка или укажите неизвестную партию" }, { status: 400 });
    }
    const aggregate = await prisma.movement.findMany({ where: { productId: data.productId }, select: { type: true, quantity: true } });
    const balance = aggregate.reduce((sum,m) => sum + (m.type === "INCOME" ? Number(m.quantity) : m.type === "EXPENSE" ? -Number(m.quantity) : Number(m.quantity)),0);
    if (Number(data.quantity) > balance) return NextResponse.json({ error: `Недостаточно остатка. Доступно: ${balance.toFixed(3)} ${product.unit === "KG" ? "кг" : "шт."}` }, { status: 409 });
  }
  const movement = await prisma.movement.create({ data: {
    type: data.type,
    productId: data.productId,
    quantity: data.quantity,
    batch,
    expiryDate: data.expiryDate ? new Date(`${data.expiryDate}T00:00:00.000Z`) : null,
    comment: data.comment || null,
    userId: user.id,
    // Provide the instant explicitly so a timezone-less PostgreSQL default cannot shift it.
    createdAt: new Date()
  }});
  return NextResponse.json({ movement });
}
