import { CameraView, useCameraPermissions } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState } from "react";
import { Share, Text, useWindowDimensions, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { t } from "../i18n";
import { type Route, useNav } from "../nav";
import { explain, useSession } from "../session";
import { Button, color, Field, font, H, Notice, P, Screen } from "../ui";

export function PairScreen({ initial = "", replaces }: { initial?: string; replaces?: string }) {
  const nav = useNav();
  const [name, setName] = useState(initial);
  const who = name.trim();
  const extra = replaces ? { replaces } : {};
  const next = (r: Route) => {
    nav.replace({ name: "pair", name0: who, ...extra }); // keeps the name when they come back
    nav.go(r);
  };
  return (
    <Screen title={t("pair.title")}>
      <Field label={t("pair.name")} placeholder={t("pair.namePlaceholder")} value={name} onChangeText={setName} maxLength={40} testID="name" />
      <H>{t("pair.together")}</H>
      <P small>{t("pair.togetherHint")}</P>
      <Button disabled={!who} label={t("pair.show")} onPress={() => next({ name: "offer", mode: "in_person", who, ...extra })} testID="show-code" />
      <Button disabled={!who} label={t("pair.scan")} onPress={() => next({ name: "scan", who, ...extra })} testID="scan-code" />
      <H>{t("pair.far")}</H>
      <P small>{t("pair.farHint")}</P>
      <Button kind="plain" disabled={!who} label={t("pair.sendLink")} onPress={() => next({ name: "offer", mode: "remote", who, ...extra })} />
      <Button kind="plain" disabled={!who} label={t("pair.haveLink")} onPress={() => next({ name: "paste", who, ...extra })} />
    </Screen>
  );
}

export function OfferScreen({ mode, who, replaces }: { mode: "in_person" | "remote"; who: string; replaces?: string }) {
  const { device, signer } = useSession();
  const [uri, setUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { width } = useWindowDimensions();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    signer.reason = t("pair.sign", { name: who });
    device.createOffer(mode, who, replaces).then(setUri, (e) => setError(explain(e)));
  }, [device, signer, mode, who, replaces]);
  return (
    <Screen title={who}>
      <P>{t(mode === "remote" ? "pair.linkBody" : "pair.showBody", { name: who })}</P>
      {error && <Notice tone="no">{error}</Notice>}
      {uri && mode === "in_person" && (
        <View accessible accessibilityLabel={t("pair.show")} style={{ alignSelf: "center", padding: 16, backgroundColor: "#FFFFFF" }}>
          <QRCode value={uri} size={Math.min(width - 72, 420)} ecl="L" />
        </View>
      )}
      {uri && mode === "remote" && (
        <>
          <Button label={t("pair.share")} onPress={() => void Share.share({ message: uri })} />
          <Button kind="plain" label={t(copied ? "pair.copied" : "pair.copy")} onPress={() => void Clipboard.setStringAsync(uri).then(() => setCopied(true))} />
        </>
      )}
      {uri && <P small>{t("pair.waiting", { name: who })}</P>}
    </Screen>
  );
}

function useAccept(who: string, replaces?: string) {
  const { device, signer } = useSession();
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const accept = async (uri: string, name = who) => {
    setState("busy");
    setError(null);
    try {
      signer.reason = t("pair.sign", { name });
      await device.acceptOffer(uri, name, replaces);
      setState("sent");
    } catch (e) {
      setError(explain(e));
      setState("idle");
    }
  };
  return { state, error, accept };
}

export function ScanScreen({ who, replaces }: { who: string; replaces?: string }) {
  const [permission, request] = useCameraPermissions();
  const { state, error, accept } = useAccept(who, replaces);
  const seen = useRef("");
  if (!permission?.granted) {
    return (
      <Screen title={t("pair.scan")}>
        <P>{t("pair.camera")}</P>
        <Button label={t("pair.allowCamera")} onPress={() => void request()} />
      </Screen>
    );
  }
  return (
    <Screen title={t("pair.scan")}>
      {error && <Notice tone="no">{error}</Notice>}
      {state === "idle" ? (
        <View style={{ height: 380, borderRadius: 16, overflow: "hidden", backgroundColor: color.ink }}>
          <CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={({ data }) => {
              if (data === seen.current) return;
              seen.current = data;
              void accept(data);
            }} />
        </View>
      ) : <P>{t("pair.waiting", { name: who })}</P>}
    </Screen>
  );
}

export function PasteScreen({ who, uri = "", replaces }: { who: string; uri?: string; replaces?: string }) {
  const [link, setLink] = useState(uri);
  const [name, setName] = useState(who);
  const { state, error, accept } = useAccept(name.trim(), replaces);
  return (
    <Screen title={t("pair.haveLink")}>
      {!who && <Field label={t("pair.name")} placeholder={t("pair.namePlaceholder")} value={name} onChangeText={setName} maxLength={40} testID="name" />}
      {!uri && <Field label={t("pair.pasteLink")} value={link} onChangeText={setLink} autoCapitalize="none" testID="link" />}
      {error && <Notice tone="no">{error}</Notice>}
      {state === "idle"
        ? <Button label={t("next")} disabled={!link.trim() || !name.trim()} onPress={() => void accept(link)} testID="accept" />
        : <P>{t("pair.waiting", { name: name.trim() })}</P>}
    </Screen>
  );
}

export function CodeScreen({ id }: { id: string }) {
  const { device, setNotice } = useSession();
  const nav = useNav();
  const l = device.links.find((x) => x.id === id);
  if (!l) return <Screen><P>{t("code.deleted")}</P></Screen>;
  const finish = (same: boolean) => void device.confirmSafetyCode(id, same).then(() => {
    if (!same) setNotice(t("code.deleted"));
    nav.home();
  });
  return (
    <Screen title={t("code.title")}>
      {l.replacesKey && <Notice tone="no">{t("code.changed", { name: l.name })}</Notice>}
      {l.trust === "remote" && <Notice>{t("code.remote", { name: l.name })}</Notice>}
      <Text accessibilityLabel={l.safetyCode.split("").join(" ")} selectable testID="safety-code"
        style={{ fontSize: 46, fontFamily: font.bold, textAlign: "center", paddingVertical: 20, color: color.ink, fontVariant: ["tabular-nums"] }}>
        {l.safetyCode}
      </Text>
      <P bold>{t("code.body")}</P>
      <Button kind="yes" label={t("code.same")} onPress={() => finish(true)} testID="same" />
      <Button kind="no" label={t("code.different")} onPress={() => finish(false)} testID="different" />
    </Screen>
  );
}
