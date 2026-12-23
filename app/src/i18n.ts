import { getLocales } from "expo-localization";
import am from "./strings/am.json";
import en from "./strings/en.json";
import om from "./strings/om.json";

export type Key = keyof typeof en;
const tables: Record<string, Partial<Record<string, string>>> = { en, am, om };
let table = tables[getLocales()[0]?.languageCode ?? "en"] ?? en;

/** Empty or missing translations fall back to English. */
export function t(key: Key, vars: Record<string, string | number> = {}): string {
  return (table[key] || en[key]).replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
}
export function setLanguage(code: string): void {
  table = tables[code] ?? en;
}
