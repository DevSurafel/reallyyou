import type { CheckRequest } from "@reallyyou/core";
import { type Key, t } from "./i18n";

/** "25000.5" -> "25,000.5". Works on the text, so no digits are ever rounded. */
export const money = (amount: string): string => amount.replace(/^\d+/, (d) => d.replace(/\B(?=(\d{3})+$)/g, ","));

export function question(r: CheckRequest, asker: string): string {
  const f = r.fields;
  const kind = f.requested_by ? "approve" : "ask";
  return t(`${kind}.${r.type}` as Key, { asker, ...f, amount: money(f.amount ?? "") });
}

/** Every field that was signed, so that nothing is hidden from the person answering. */
export function rows(r: CheckRequest): [string, string][] {
  const f = r.fields;
  const out: [Key, string | undefined][] = [
    ["row.amount", f.amount && `${money(f.amount)} ${f.currency}`], ["row.payee", f.payee], ["row.target", f.target], ["row.new_details", f.new_details],
    ["row.detail", f.detail], ["row.reason", f.reason], ["row.requested_by", f.requested_by], ["row.channel", t(`channel.${r.channel}` as Key)],
  ];
  return out.filter((x): x is [Key, string] => !!x[1]).map(([k, v]) => [t(k), v]);
}
