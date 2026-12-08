import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { categoryLabels, DISPLAY_TIME_ZONE, unitLabels } from "@/lib/format";
import { NextResponse } from "next/server";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
  const rows = await prisma.movement.findMany({ orderBy: { createdAt: "desc" }, include: { product: true, user: true } });
  const escape = (v: string) => `"${v.replaceAll('"','""')}"`;
  const lines = [
    ["Дата","Операция","Категория","Товар","Количество","Единица","Партия","Срок годности","Сотрудник","Комментарий"].map(escape).join(";"),
    ...rows.map(m => [
      m.createdAt.toLocaleString("ru-RU", { timeZone: DISPLAY_TIME_ZONE }),
      m.type === "INCOME" ? "Приход" : m.type === "EXPENSE" ? "Расход" : "Корректировка",
      categoryLabels[m.product.category],
      m.product.name,
      String(Number(m.quantity)).replace(".",","),
      unitLabels[m.product.unit],
      m.batch || "",
      m.expiryDate ? m.expiryDate.toLocaleDateString("ru-RU", { timeZone: DISPLAY_TIME_ZONE }) : "",
      m.user.name,
      m.comment || ""
    ].map(escape).join(";"))
  ];
  const csv = "\\uFEFF" + lines.join("\\r\\n");
  return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="stock-movements.csv"' } });
}
