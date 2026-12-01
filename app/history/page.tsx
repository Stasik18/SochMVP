import { AppShell } from "@/components/app-shell";
import { prisma } from "@/lib/prisma";
import { categoryLabels, formatDate, formatQuantity, unitLabels } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function HistoryPage() {
  const movements = await prisma.movement.findMany({ orderBy: { createdAt: "desc" }, take: 500, include: { product: true, user: { select: { name: true } } } });
  return <AppShell active="history">
    <div className="topbar"><div><h1>История операций</h1><div className="subtitle">Последние 500 движений по всем товарам.</div></div><a className="btn secondary" href="/api/movements/export">Экспорт CSV</a></div>
    <section className="panel"><div className="table-wrap"><table><thead><tr><th>Дата</th><th>Операция</th><th>Категория</th><th>Товар</th><th>Количество</th><th>Партия</th><th>Срок годности</th><th>Сотрудник</th></tr></thead><tbody>
      {movements.map(m=><tr key={m.id}><td className="muted">{formatDate(m.createdAt)}</td><td><span className={`badge ${m.type==="INCOME"?"income":"expense"}`}>{m.type==="INCOME"?"Приход":m.type==="EXPENSE"?"Расход":"Корректировка"}</span></td><td>{categoryLabels[m.product.category]}</td><td><strong>{m.product.name}</strong></td><td className="qty">{m.type==="EXPENSE"?"−":"+"}{formatQuantity(m.quantity)} {unitLabels[m.product.unit]}</td><td>{m.batch || "—"}</td><td>{m.expiryDate ? new Intl.DateTimeFormat("ru-RU").format(m.expiryDate) : "—"}</td><td>{m.user.name}</td></tr>)}
      {movements.length===0 && <tr><td colSpan={8} className="empty">Операций пока нет.</td></tr>}
    </tbody></table></div></section>
  </AppShell>;
}
