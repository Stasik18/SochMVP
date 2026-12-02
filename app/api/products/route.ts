import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";

const schema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.enum(["PACKAGING","SPICES","PRODUCTS","RAW_MATERIAL"]),
  unit: z.enum(["KG","PCS","ROLL","PACK"])
});

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role === "VIEWER") return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Проверь данные товара" }, { status: 400 });
  if (parsed.data.category !== "PACKAGING" && parsed.data.unit !== "KG") {
    return NextResponse.json({ error: "Для этой категории доступна только единица измерения кг" }, { status: 400 });
  }
  try {
    const product = await prisma.product.create({ data: parsed.data });
    return NextResponse.json({ product });
  } catch {
    return NextResponse.json({ error: "Товар с таким названием уже существует в категории" }, { status: 409 });
  }
}
