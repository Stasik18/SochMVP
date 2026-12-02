import { AppShell } from "@/components/app-shell";
import { prisma } from "@/lib/prisma";
import MovementForm from "@/components/movement-form";

export const dynamic = "force-dynamic";

export default async function MovementPage() {
  const products = await prisma.product.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, category: true, unit: true } });
  return <AppShell active="movement">
    <div className="topbar"><div><h1>Новое движение</h1><div className="subtitle">Оформи приход или расход товара.</div></div></div>
    <div className="form-card"><MovementForm products={products}/></div>
  </AppShell>;
}
