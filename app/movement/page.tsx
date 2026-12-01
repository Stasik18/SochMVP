import { AppShell } from "@/components/app-shell";
import { prisma } from "@/lib/prisma";
import MovementForm from "@/components/movement-form";

export const dynamic = "force-dynamic";

export default async function MovementPage() {
  const products = await prisma.product.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, category: true, unit: true } });
  const batches = products.length ? await prisma.movement.findMany({
    where: { productId: { in: products.map(product => product.id) }, type: "INCOME", batch: { not: null } },
    distinct: ["productId", "batch"],
    select: { productId: true, batch: true },
  }) : [];
  const batchesByProduct = new Map<string, string[]>();
  for (const movement of batches) {
    if (!movement.batch) continue;
    batchesByProduct.set(movement.productId, [...(batchesByProduct.get(movement.productId) ?? []), movement.batch]);
  }
  const productsWithBatches = products.map(product => ({ ...product, batches: batchesByProduct.get(product.id) ?? [] }));
  return <AppShell active="movement">
    <div className="topbar"><div><h1>Новое движение</h1><div className="subtitle">Оформи приход или расход товара.</div></div></div>
    <div className="form-card"><MovementForm products={productsWithBatches}/></div>
  </AppShell>;
}
