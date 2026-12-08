import type { Unit } from "@prisma/client";

export const categoryLabels = {
  PACKAGING: "Упаковка",
  SPICES: "Специи",
  PRODUCTS: "Продукция",
  RAW_MATERIAL: "Сырьё"
} as const;

export const unitLabels: Record<Unit, string> = { KG: "кг", PCS: "шт.", ROLL: "рул.", PACK: "упак." };
export const unitLongLabels: Record<Unit, string> = { KG: "кг", PCS: "шт.", ROLL: "рулон", PACK: "упаковка" };
export const DISPLAY_TIME_ZONE = "Europe/Minsk";
export const UNKNOWN_BATCH = "Неизвестная партия";
const russianPluralRules = new Intl.PluralRules("ru-RU");
const unitPluralForms = {
  ROLL: { zero: "рулонов", one: "рулон", two: "рулона", few: "рулона", many: "рулонов", other: "рулона" },
  PACK: { zero: "упаковок", one: "упаковка", two: "упаковки", few: "упаковки", many: "упаковок", other: "упаковки" }
} as const;

export function formatQuantity(value: number | string) {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 }).format(Number(value));
}

export function formatQuantityWithUnit(value: number | string, unit: Unit) {
  const quantity = Number(value);
  let unitLabel: string;

  if (unit === "KG") unitLabel = "кг";
  else if (unit === "PCS") unitLabel = "шт.";
  else unitLabel = unitPluralForms[unit][russianPluralRules.select(Math.abs(quantity))];

  return `${formatQuantity(value)}\u00a0${unitLabel}`;
}

export function formatDate(value: Date | string) {
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: DISPLAY_TIME_ZONE }).format(new Date(value));
}
