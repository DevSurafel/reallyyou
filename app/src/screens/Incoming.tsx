import { useState } from "react";
import { question, rows } from "../describe";
import { t } from "../i18n";
import { useNav } from "../nav";
import { explain, useSession, useTick } from "../session";
import { Button, Notice, P, Rows, Screen } from "../ui";

export function IncomingScreen({ hash }: { hash?: string }) {
  const { device, signer, nameOf } = useSession();
  const nav = useNav();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reported, setReported] = useState(false);
  // Once shown, a question stays on screen: a newer one must not slide under the finger that is about to press.
  const [shown, setShown] = useState(hash);
  useTick();
  const first = device.incoming.find((x) => x.status === "waiting");
  if (!shown && first) setShown(first.hash);
  const c = device.incoming.find((x) => x.hash === shown);

  if (!c) {
    return (
      <Screen title={t("incoming.none")}>
        <P>{t("incoming.noneBody")}</P>
        {device.links.filter((l) => l.status === "verified").map((l) => (
          <Button key={l.id} kind="plain" label={t("words.mine", { name: l.name })} hint={t("contact.words")} onPress={() => nav.go({ name: "words", id: l.id })} />
        ))}
      </Screen>
    );
  }
  const name = nameOf(c.linkId);
  const link = device.links.find((l) => l.id === c.linkId);
  const approve = !!c.request.fields.requested_by;
  const answer = async (a: "yes" | "no") => {
    setBusy(true);
    setError(null);
    try {
      signer.reason = t(a === "yes" ? "incoming.signYes" : "incoming.signNo");
      await device.answer(c.hash, a);
    } catch (e) {
      setError(explain(e));
    }
    setBusy(false);
  };
  if (c.status !== "waiting") {
    const tone = c.status === "yes" ? "yes" : c.status === "no" ? "no" : "warn";
    return (
      <Screen title={t("incoming.title", { name })}>
        <Notice tone={tone}>{t(c.status === "yes" ? "incoming.sentYes" : c.status === "no" ? "incoming.sentNo" : "incoming.expired", { name })}</Notice>
        {c.status === "no" && (reported
          ? <P>{t("incoming.reported", { name })}</P>
          : <Button kind="plain" label={t("incoming.report")} onPress={() => void device.reportImpersonation(c.hash).then(() => setReported(true), (e) => setError(explain(e)))} testID="report" />)}
        {error && <Notice tone="no">{error}</Notice>}
        <Button label={t("done")} onPress={nav.home} testID="done" />
      </Screen>
    );
  }
  return (
    <Screen title={question(c.request, name)} footer={
      // Same size, side by side, always on screen: "no" must never be harder to reach than "yes".
      <>
        <Button half kind="no" disabled={busy} label={t(approve ? "incoming.noApprove" : "incoming.no")} onPress={() => void answer("no")} testID="answer-no" />
        <Button half kind="yes" disabled={busy} label={t(approve ? "incoming.yesApprove" : "incoming.yes")} onPress={() => void answer("yes")} testID="answer-yes" />
      </>
    }>
      <P>{t("incoming.title", { name })}.{link?.trust === "remote" ? ` ${t("incoming.weakLink", { name })}` : ""}</P>
      <P bold>{t("incoming.warning")}</P>
      <Rows rows={rows(c.request)} />
      {error && <Notice tone="no">{error}</Notice>}
    </Screen>
  );
}
