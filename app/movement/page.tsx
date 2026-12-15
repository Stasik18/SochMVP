import { AppShell } from "@/components/app-shell";
import { prisma } from "@/lib/prisma";
import MovementForm from "@/components/movement-form";
import { getAvailableLotOptions } from "@/lib/inventory-lots";

export const dynamic = "force-dynamic";

export default async function MovementPage() {
  const products = await prisma.product.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, category: true, unit: true } });
  const { lots, unallocated } = await getAvailableLotOptions(prisma, products.map((product) => product.id));
  const lotOptions = lots.map((lot) => ({ ...lot, remainingQuantity: lot.remainingQuantity.toString(), createdAt: lot.createdAt.toISOString(), expiryDate: lot.expiryDate?.toISOString() ?? null }));
  const unallocatedOptions = unallocated.map((stock) => ({ ...stock, quantity: stock.quantity.toString() }));
  return <AppShell active="movement">
    <div className="topbar"><div><h1>Новое движение</h1><div className="subtitle">Оформи приход или расход товара.</div></div></div>
    <div className="form-card"><MovementForm products={products} lots={lotOptions} unallocatedStock={unallocatedOptions}/></div>
  </AppShell>;
}
