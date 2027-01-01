import { useState } from "react";
import { Text } from "react-native";
import { t } from "../i18n";
import { useNav } from "../nav";
import { print, shareText } from "../platform/files";
import { cardHtml } from "../receiptHtml";
import { canLockToBiometrics } from "../platform/keys";
import { explain, useSession } from "../session";
import { Button, color, Field, font, H, Item, List, Notice, P, Screen, Switch } from "../ui";

export function SettingsScreen() {
  const { device, signer, simple, setSimple, push, turnOnPush, setRelay, erase, setBiometricOnly, setNotice } = useSession();
  const nav = useNav();
  const [relay, setRelayText] = useState(device.relayAddress);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [change, setChange] = useState(false);
  const biometric = signer.lock === "biometric";
  const locked = device.links.length > 0;
  const saveRelay = () => {
    const url = relay.trim().replace(/\/$/, "");
    if (!/^https:\/\/[^\s/]+/.test(url)) return setError(t("settings.relayBad"));
    setError(null);
    setRelay(url).catch(() => setError(t("error.relay")));
  };
  return (
    <Screen title={t("settings.title")}>
      <List>
      <Switch on={simple} label={t("settings.simple")} onPress={() => setSimple(!simple)} testID="simple" />
      <Item label={t("settings.family")} onPress={() => nav.go({ name: "family" })} testID="family" />
      {simple && <Item label={t("home.contacts")} onPress={() => nav.go({ name: "contacts" })} />}
      <Item label={t("settings.backup")} onPress={() => nav.go({ name: "backup" })} testID="backup" />
      </List>
      <H>{t("settings.push")}</H>
      {push && <P>{t(`settings.push.${push}`)}</P>}
      {push !== "on" && <Button kind="plain" label={t("retry")} onPress={() => void turnOnPush()} />}
      <H>{t("settings.key")}</H>
      <P>{t(`settings.key.${signer.level}`)}</P>
      {biometric || canLockToBiometrics() ? (
        <List>
          <Switch on={biometric} label={t("settings.bio")} hint={t(biometric ? "settings.bioOn" : "settings.bioOff")} onPress={() => setChange(!change)} testID="biometric" />
        </List>
      ) : <P small>{t("settings.bioNone")}</P>}
      {change && (
        <>
          <Notice>{t(locked ? "settings.bioWarn" : "settings.bioWarnEmpty")}</Notice>
          <Button label={t(biometric ? "settings.bioTurnOff" : "settings.bioTurnOn")} onPress={() => void setBiometricOnly(!biometric).catch((e) => setNotice(explain(e)))} testID="biometric-confirm" />
          <Button kind="plain" label={t("cancel")} onPress={() => setChange(false)} />
        </>
      )}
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
      <Text selectable style={{ fontSize: 24, lineHeight: 38, fontFamily: font.semibold, color: color.ink }}>{b.phrase.split(" ").map((w, i) => `${i + 1}. ${w}`).join("   ")}</Text>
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
