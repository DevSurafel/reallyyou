import { useState } from "react";
import { Text } from "react-native";
import { t } from "../i18n";
import { useNav } from "../nav";
import { print, shareText } from "../platform/files";
import { cardHtml } from "../receiptHtml";
import { useSession } from "../session";
import { Button, color, Field, H, Notice, P, Screen } from "../ui";

export function SettingsScreen() {
  const { device, signer, simple, setSimple, push, turnOnPush, setRelay, erase } = useSession();
  const nav = useNav();
  const [relay, setRelayText] = useState(device.relayAddress);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const locked = device.links.length > 0;
  const saveRelay = () => {
    const url = relay.trim().replace(/\/$/, "");
    if (!/^https:\/\/[^\s/]+/.test(url)) return setError(t("settings.relayBad"));
    setError(null);
    setRelay(url).catch(() => setError(t("error.relay")));
  };
  return (
    <Screen title={t("settings.title")}>
      <Button kind={simple ? "brand" : "plain"} label={`${simple ? "✓ " : ""}${t("settings.simple")}`} onPress={() => setSimple(!simple)} testID="simple" />
      <Button kind="plain" label={t("settings.family")} onPress={() => nav.go({ name: "family" })} testID="family" />
      {simple && <Button kind="plain" label={t("home.contacts")} onPress={() => nav.go({ name: "contacts" })} />}
      <Button kind="plain" label={t("settings.backup")} onPress={() => nav.go({ name: "backup" })} testID="backup" />
      <H>{t("settings.push")}</H>
      {push && <P>{t(`settings.push.${push}`)}</P>}
      {push !== "on" && <Button kind="plain" label={t("retry")} onPress={() => void turnOnPush()} />}
      <H>{t("settings.key")}</H>
      <P>{t(`settings.key.${signer.level}`)}</P>
      <H>{t("settings.relay")}</H>
      {locked ? <><P>{device.relayAddress}</P><P small>{t("settings.relayLocked")}</P></> : (
        <>
          <Field label={t("settings.relay")} value={relay} onChangeText={setRelayText} autoCapitalize="none" keyboardType="url" />
          <Button kind="plain" label={t("save")} onPress={saveRelay} />
        </>
      )}
      {error && <Notice tone="no">{error}</Notice>}
      <P small>{t("settings.crash")}</P>
      <Button kind={sure ? "no" : "plain"} label={t(sure ? "settings.eraseConfirm" : "settings.erase")} onPress={() => (sure ? void erase().then(nav.home) : setSure(true))} />
    </Screen>
  );
}

export function BackupScreen() {
  const { device } = useSession();
  const [b] = useState(() => device.exportBackup());
  return (
    <Screen title={t("backup.title")}>
      <P>{t("backup.body")}</P>
      <Notice>{t("backup.words")}</Notice>
      <Text selectable style={{ fontSize: 24, lineHeight: 38, fontWeight: "600", color: color.ink }}>{b.phrase.split(" ").map((w, i) => `${i + 1}. ${w}`).join("   ")}</Text>
      <Button label={t("backup.share")} onPress={() => void shareText("reallyyou-backup.json", b.file, "application/json")} />
    </Screen>
  );
}

export function FamilyScreen() {
  const nav = useNav();
  return (
    <Screen title={t("family.title")}>
      <P>1. {t("family.1")}</P>
      <P>2. {t("family.2")}</P>
      <Button label={t("family.pair")} onPress={() => nav.go({ name: "pair" })} />
      <P>3. {t("family.3")}</P>
      <P>4. {t("family.4")}</P>
      <Button kind="plain" label={t("family.print")} onPress={() => void print(cardHtml())} />
    </Screen>
  );
}
