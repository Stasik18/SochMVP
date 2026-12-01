export const categoryLabels = {
  PACKAGING: "Упаковка",
  SPICES: "Специи",
  PRODUCTS: "Продукция"
} as const;

export const unitLabels = { KG: "кг", PCS: "шт." } as const;

export function formatQuantity(value: number | string) {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 }).format(Number(value));
}

export function formatDate(value: Date | string) {
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}
