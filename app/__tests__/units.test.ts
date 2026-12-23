import { buildRequest, buildReceipt, fingerprint, ready, REQUEST_TYPES, signAnswer, SoftwareSigner } from "@reallyyou/core";
import { money, question, rows } from "../src/describe";
import { setLanguage, t } from "../src/i18n";
import { cardHtml, receiptHtml } from "../src/receiptHtml";
import am from "../src/strings/am.json";
import en from "../src/strings/en.json";
import om from "../src/strings/om.json";

beforeAll(() => ready());
test("money keeps every digit", () => {
  expect(["25000", "999", "1234567.50", "123456789012345.12345678"].map(money)).toEqual(["25,000", "999", "1,234,567.50", "123,456,789,012,345.12345678"]);
});
test("every request type has a question, and every signed field is shown", () => {
  const fields = { money_transfer: { amount: "5", currency: "ETB", payee: "Pp" }, share_code: {}, access_change: { target: "Tt" }, bank_detail_change: { payee: "Pp", new_details: "Nn" }, presence: {}, other: { detail: "Dd" } };
  const fp = fingerprint(SoftwareSigner.generate().publicKey);
  for (const type of REQUEST_TYPES) for (const by of [{}, { requested_by: "Dana", reason: "Rr" }]) {
    const r = buildRequest({ type, fields: { ...fields[type], ...by } }, fp, fp, 1);
    expect(question(r, "Alice")).not.toMatch(/[{}]|undefined/);
    const shown = rows(r).map(([, v]) => v).join("|");
    for (const v of Object.values(r.fields)) expect(shown).toContain(v);
  }
});
test("translations have the same keys, and empty ones fall back to English", () => {
  for (const x of [am, om]) {
    expect(x._status).toMatch(/needs native review/);
    expect(Object.keys(x).filter((k) => k !== "_status").sort()).toEqual(Object.keys(en).sort());
  }
  setLanguage("am");
  expect(t("home.check")).toBe("Check someone");
  setLanguage("en");
});
test("receipt page escapes what the other side wrote", async () => {
  const a = SoftwareSigner.generate(), b = SoftwareSigner.generate();
  const r = buildRequest({ type: "other", fields: { detail: "<script>alert(1)</script>" } }, fingerprint(a.publicKey), fingerprint(b.publicKey), 1);
  const html = receiptHtml(buildReceipt(r, await signAnswer(r, "yes", b, 2), b.publicKey, 3), "<b>Bob</b>");
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("<b>Bob");
  expect(cardHtml()).toContain("GREEN");
});
