import { type Receipt, requestHash } from "@reallyyou/core";
import { rows } from "./describe";
import { t } from "./i18n";

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (s: number): string => `${new Date(s * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC`;

export const receiptRows = (r: Receipt): [string, string][] => [
  ...rows(r.request), [t("row.answer"), t(r.answer.answer === "yes" ? "receipt.yes" : "receipt.no")],
  [t("row.asked"), when(r.request.created_at)], [t("row.answered"), when(r.answer.answered_at)],
];
export function receiptHtml(r: Receipt, name: string): string {
  const all: [string, string][] = [...receiptRows(r), [t("row.key"), r.request.asked], [t("row.hash"), requestHash(r.request)]];
  return `<!doctype html><meta charset="utf-8"><style>body{font:15px/1.5 sans-serif;margin:40px;color:#10201b}td{padding:8px 24px 8px 0;border-bottom:1px solid #b9c4bf;vertical-align:top;overflow-wrap:anywhere}td:first-child{color:#4a5751;white-space:nowrap}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:10px}</style>
<h1>ReallyYou: ${esc(t("receipt.title"))}</h1><p>${esc(name)}</p><table>${all.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>
<p>${esc(t("receipt.note", { name }))}</p><pre>${esc(JSON.stringify(r))}</pre>`;
}
export function cardHtml(): string {
  return `<!doctype html><meta charset="utf-8"><style>@page{size:A5 landscape;margin:12mm}body{font:22px/1.4 sans-serif;color:#10201b}h1{font-size:32px;line-height:1.2;margin:0 0 14px}li{margin:8px 0}b{display:block;margin-top:16px;border:4px solid #b3201e;border-radius:10px;padding:10px 14px;color:#b3201e}</style>
<h1>${esc(t("card.title"))}</h1><ol>${(["card.1", "card.2", "card.3", "card.4"] as const).map((k) => `<li>${esc(t(k))}</li>`).join("")}</ol><b>${esc(t("card.never"))}</b>`;
}
