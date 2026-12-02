"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { UNKNOWN_BATCH } from "@/lib/format";
import type { Unit } from "@prisma/client";

type Product = { id: string; name: string; category: "PACKAGING"|"SPICES"|"PRODUCTS"|"RAW_MATERIAL"; unit: Unit; batches: string[] };
const categories = [{value:"PACKAGING",label:"Упаковка"},{value:"SPICES",label:"Специи"},{value:"PRODUCTS",label:"Продукция"},{value:"RAW_MATERIAL",label:"Сырьё"}] as const;
const units: Record<Unit, string> = { KG: "кг", PCS: "шт.", ROLL: "рул.", PACK: "упак." };
const packagingUnits: Unit[] = ["KG", "PCS", "ROLL", "PACK"];

export default function MovementForm({ products: initialProducts }: { products: Product[] }) {
  const router = useRouter();
  const [products,setProducts] = useState(initialProducts);
  const [category,setCategory] = useState<Product["category"]>("PRODUCTS");
  const [productId,setProductId] = useState("");
  const [type,setType] = useState<"INCOME"|"EXPENSE">("INCOME");
  const [quantity,setQuantity] = useState("");
  const [batch,setBatch] = useState("");
  const [expiryDate,setExpiryDate] = useState("");
  const [comment,setComment] = useState("");
  const [newName,setNewName] = useState("");
  const [newUnit,setNewUnit] = useState<Unit>("KG");
  const [creating,setCreating] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const filtered = useMemo(() => products.filter(p => p.category === category),[products,category]);
  const selectedProduct = products.find(p => p.id === productId);
  const selectableUnits = category === "PACKAGING" ? packagingUnits : ["KG" as Unit];

  function changeType(nextType: "INCOME"|"EXPENSE") {
    setType(nextType);
    if (nextType === "EXPENSE") setBatch(UNKNOWN_BATCH);
    else if (batch === UNKNOWN_BATCH) setBatch("");
  }

  function changeProduct(nextProductId: string) {
    setProductId(nextProductId);
    if (type === "EXPENSE") setBatch(UNKNOWN_BATCH);
  }

  async function createProduct() {
    if (!newName.trim()) return;
    if (category !== "PACKAGING" && newUnit !== "KG") {
      setError("Для этой категории доступна только единица измерения кг");
      return;
    }
    setBusy(true); setError("");
    const response = await fetch("/api/products",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:newName.trim(),category,unit:newUnit})});
    const data = await response.json();
    if (!response.ok) { setError(data.error || "Не удалось создать товар"); setBusy(false); return; }
    setProducts(prev => [...prev,data.product]); setProductId(data.product.id); setNewName(""); setCreating(false); setBusy(false);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const response = await fetch("/api/movements",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type,productId,quantity,batch,expiryDate:expiryDate || null,comment})});
    const data = await response.json();
    if (!response.ok) { setError(data.error || "Не удалось сохранить операцию"); setBusy(false); return; }
    router.push("/"); router.refresh();
  }

  return <form onSubmit={submit}>
    <div className="notice">Остатки изменяются только после сохранения операции. История движений сохраняется.</div>
    <div className="form-grid">
      <div className="field"><label>Тип операции</label><select value={type} onChange={e=>changeType(e.target.value as "INCOME"|"EXPENSE")}><option value="INCOME">Приход</option><option value="EXPENSE">Расход</option></select></div>
      <div className="field"><label>Категория</label><select value={category} onChange={e=>{setCategory(e.target.value as Product["category"]);setProductId("");if(e.target.value !== "PACKAGING")setNewUnit("KG");}}>{categories.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
      <div className="field full"><label>Наименование товара</label><select value={productId} onChange={e=>changeProduct(e.target.value)} required><option value="">Выбери товар</option>{filtered.map(p=><option key={p.id} value={p.id}>{p.name} · {units[p.unit]}</option>)}</select>
        <button type="button" className="btn secondary" style={{justifySelf:"start"}} onClick={()=>setCreating(v=>!v)}>+ Добавить новый товар</button>
      </div>
      {creating && <><div className="field"><label>Название нового товара</label><input value={newName} onChange={e=>setNewName(e.target.value)} placeholder="Например, Свинина по-деревенски"/></div><div className="field"><label>Единица измерения</label><select value={newUnit} onChange={e=>setNewUnit(e.target.value as Unit)}>{selectableUnits.map(unit=><option key={unit} value={unit}>{units[unit]}</option>)}</select></div><div className="field full"><button type="button" className="btn secondary" disabled={busy || !newName.trim() || (category !== "PACKAGING" && newUnit !== "KG")} onClick={createProduct}>Создать товар</button></div></>}
      <div className="field"><label>Количество ({productId ? units[products.find(p=>p.id===productId)?.unit || "KG"] : "ед."})</label><input type="number" min="0.001" step="0.001" value={quantity} onChange={e=>setQuantity(e.target.value)} placeholder="0.000" required/></div>
      <div className="field"><label>Партия</label>{type === "EXPENSE" ? <><select value={batch || UNKNOWN_BATCH} onChange={e=>setBatch(e.target.value)}><option value={UNKNOWN_BATCH}>{UNKNOWN_BATCH}</option>{selectedProduct?.batches.map(value=><option key={value} value={value}>{value}</option>)}</select><span className="field-hint">Выбери партию из приходов по этому товару.</span></> : <input value={batch} onChange={e=>setBatch(e.target.value)} placeholder="Номер партии"/>}</div>
      <div className="field"><label>Срок годности</label><input type="date" value={expiryDate} onChange={e=>setExpiryDate(e.target.value)}/></div>
      <div className="field full"><label>Комментарий</label><textarea value={comment} onChange={e=>setComment(e.target.value)} placeholder="Необязательно"/></div>
    </div>
    {error && <div className="error" style={{marginTop:16}}>{error}</div>}
    <div className="form-actions"><button className="btn" disabled={busy || !productId}>{busy ? "Сохраняю..." : "Сохранить движение"}</button></div>
  </form>;
}
