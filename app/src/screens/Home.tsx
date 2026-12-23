import type { Link } from "@reallyyou/core";
import { useState } from "react";
import { type Key, t } from "../i18n";
import { useNav } from "../nav";
import { pickText } from "../platform/files";
import { explain, useSession } from "../session";
import { Button, Field, Notice, P, Screen } from "../ui";

export function WelcomeScreen() {
  const { setUp } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const [words, setWords] = useState("");
  const { setNotice } = useSession();
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as { code?: string }).code === "NO_LOCK" ? t("welcome.needLock") : restore ? t("backup.bad") : explain(e));
    }
    setBusy(false);
  };
  if (restore) {
    return (
      <Screen back={false} title={t("backup.restoreTitle")}>
        <P>{t("backup.body")}</P>
        <Button kind="plain" label={file ? t("backup.picked") : t("backup.pick")} onPress={() => void run(async () => setFile(await pickText()))} />
        <Field label={t("backup.enter")} value={words} onChangeText={setWords} autoCapitalize="none" multiline />
        {error && <Notice tone="no">{error}</Notice>}
        <Button label={t("backup.restore")} disabled={busy || !file || !words.trim()} onPress={() => void run(async () => {
          const count = await (await setUp()).restoreBackup(file!, words);
          setNotice(t("backup.restored", { count }));
        })} />
        <Button kind="plain" label={t("cancel")} onPress={() => setRestore(false)} />
      </Screen>
    );
  }
  return (
    <Screen back={false} title={t("welcome.title")}>
      <P>{t("welcome.body")}</P>
      <P bold>{t("tagline")}</P>
      {error && <Notice tone="no">{error}</Notice>}
      <Button label={t("welcome.start")} hint={t("welcome.noAccount")} disabled={busy} onPress={() => void run(async () => void (await setUp()))} testID="setup" />
      <Button kind="plain" label={t("welcome.restore")} onPress={() => setRestore(true)} />
    </Screen>
  );
}

export function HomeScreen() {
  const { device, simple, nameOf } = useSession();
  const nav = useNav();
  const waiting = device.incoming.filter((c) => c.status === "waiting");
  const links = device.links;
  const usable = links.filter((l) => l.status === "verified");
  return (
    <Screen back={false} title="ReallyYou">
      {waiting.map((c) => (
        <Button key={c.hash} label={t("home.waiting", { name: nameOf(c.linkId) })} hint={t("home.open")} onPress={() => nav.go({ name: "incoming", hash: c.hash })} />
      ))}
      <Button huge kind="yes" label={t("home.check")} hint={t("home.checkHint")} testID="check"
        onPress={() => nav.go(usable.length ? { name: "check" } : { name: "pair" })} />
      <Button huge label={t("home.checkMe")} hint={t("home.checkMeHint")} onPress={() => nav.go({ name: "incoming" })} testID="check-me" />
      {links.length === 0 && <P>{t("home.empty")}</P>}
      {simple && links.length > 0 ? (
        <Button kind="plain" label={t("home.settings")} onPress={() => nav.go({ name: "settings" })} testID="settings" />
      ) : (
        <>
          <Button kind="plain" label={t("home.add")} onPress={() => nav.go({ name: "pair" })} testID="add" />
          {links.length > 0 && <Button kind="plain" label={t("home.contacts")} onPress={() => nav.go({ name: "contacts" })} testID="contacts" />}
          {device.receipts.length > 0 && <Button kind="plain" label={t("home.receipts")} onPress={() => nav.go({ name: "receipts" })} testID="receipts" />}
          <Button kind="plain" label={t("home.settings")} onPress={() => nav.go({ name: "settings" })} testID="settings" />
        </>
      )}
    </Screen>
  );
}

export const trustLabel = (l: Link): string => t((l.status === "verified" ? `trust.${l.trust}` : `trust.${l.status}`) as Key);

export function ContactsScreen() {
  const { device } = useSession();
  const nav = useNav();
  return (
    <Screen title={t("home.contacts")}>
      {device.links.map((l) => (
        <Button key={l.id} kind="plain" label={l.name} hint={trustLabel(l)}
          onPress={() => nav.go(l.status === "confirm_code" ? { name: "code", id: l.id } : { name: "contact", id: l.id })} />
      ))}
      <Button label={t("home.add")} onPress={() => nav.go({ name: "pair" })} />
    </Screen>
  );
}

export function ContactScreen({ id }: { id: string }) {
  const { device } = useSession();
  const nav = useNav();
  const [sure, setSure] = useState(false);
  const l = device.links.find((x) => x.id === id);
  if (!l) return <Screen><P>{t("receipt.unknown")}</P></Screen>;
  const name = l.name;
  return (
    <Screen title={name}>
      <P>{trustLabel(l)}</P>
      {l.status === "key_changed" ? (
        <>
          <Notice tone="no">{t("contact.keyChanged", { name })}</Notice>
          <Button label={t("contact.repair")} onPress={() => nav.go({ name: "pair", name0: name, replaces: id })} />
        </>
      ) : (
        <>
          <Button kind="yes" label={t("contact.check", { name })} onPress={() => nav.go({ name: "check", id })} />
          <Button kind="plain" label={t("contact.words")} onPress={() => nav.go({ name: "words", id })} />
          <Button kind="plain" label={t("contact.repair")} onPress={() => nav.go({ name: "pair", name0: name, replaces: id })} />
        </>
      )}
      <Button kind={sure ? "no" : "plain"} label={t(sure ? "contact.removeConfirm" : "contact.remove")}
        onPress={() => (sure ? void device.removeLink(id).then(nav.home) : setSure(true))} />
    </Screen>
  );
}
