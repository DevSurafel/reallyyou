import { requestHash } from "@reallyyou/core";
import { rows } from "../describe";
import { t } from "../i18n";
import { useNav } from "../nav";
import { sharePdf, shareText } from "../platform/files";
import { receiptHtml, receiptRows } from "../receiptHtml";
import { useSession } from "../session";
import { Button, Item, List, P, Rows, Screen } from "../ui";

export function ReceiptsScreen() {
  const { device } = useSession();
  const nav = useNav();
  return (
    <Screen title={t("receipts.title")}>
      {device.receipts.length === 0 && <P>{t("receipts.empty")}</P>}
      <List>{device.receipts.map((r) => {
        const hash = requestHash(r.request);
        return (
          <Item key={hash} label={t(r.answer.answer === "yes" ? "receipt.yes" : "receipt.no")}
            hint={`${rows(r.request).slice(0, 2).map(([, v]) => v).join(", ")}. ${new Date(r.received_at * 1000).toLocaleString()}`} onPress={() => nav.go({ name: "receipt", hash })} />
        );
      })}</List>
    </Screen>
  );
}
export function ReceiptScreen({ hash }: { hash: string }) {
  const { device, nameOf } = useSession();
  const r = device.receipts.find((x) => requestHash(x.request) === hash);
  if (!r) return <Screen><P>{t("receipts.empty")}</P></Screen>;
  const name = nameOf(device.checks.find((c) => c.hash === hash)?.linkId ?? "");
  return (
    <Screen title={`${t("receipt.title")}: ${name}`}>
      <Rows rows={receiptRows(r)} />
      <P small>{t("receipt.note", { name })}</P>
      <Button label={t("receipt.pdf")} onPress={() => void sharePdf(receiptHtml(r, name))} />
      <Button kind="plain" label={t("receipt.json")} onPress={() => void shareText(`reallyyou-receipt-${r.request.created_at}.json`, JSON.stringify(r, null, 2), "application/json")} />
    </Screen>
  );
}
