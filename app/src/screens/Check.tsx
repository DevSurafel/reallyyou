import { type Channel, CHANNELS, ReallyYouError, REQUEST_TYPES, type RequestFields, type RequestType } from "@reallyyou/core";
import { getLocales } from "expo-localization";
import { useState } from "react";
import { View } from "react-native";
import { rows } from "../describe";
import { type Key, t } from "../i18n";
import { useNav } from "../nav";
import { explain, useSession, useTick } from "../session";
import { mark } from "../timing";
import { Button, Choice, color, Field, Item, List, Notice, P, Rows, Screen } from "../ui";

const TYPES: RequestType[] = ["money_transfer", "presence", "share_code", "bank_detail_change", "access_change", "other"];
const FIELDS: Record<RequestType, [keyof RequestFields, Key][]> = {
  money_transfer: [["amount", "check.amount"], ["currency", "check.currency"], ["payee", "check.payee"]],
  bank_detail_change: [["payee", "check.owner"], ["new_details", "check.new_details"]],
  access_change: [["target", "check.target"]], other: [["detail", "check.detail"]], share_code: [], presence: [],
};
if (TYPES.length !== REQUEST_TYPES.length) throw new Error("a request type has no template");

export function CheckScreen({ id: given }: { id?: string }) {
  const { device } = useSession();
  const nav = useNav();
  const usable = device.links.filter((l) => l.status === "verified");
  const [id, setId] = useState(given ?? (usable.length === 1 ? usable[0]!.id : undefined));
  const [type, setType] = useState<RequestType | null>(null);
  const [fields, setFields] = useState<RequestFields>({ currency: getLocales()[0]?.currencyCode ?? "" });
  const [channel, setChannel] = useState<Channel>("phone_call");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const who = usable.find((l) => l.id === id);

  const send = async (kind: RequestType) => {
    mark("tap");
    const wanted: (keyof RequestFields)[] = [...FIELDS[kind].map(([k]) => k), ...(kind === "presence" ? [] : (["reason"] as const))];
    const clean: RequestFields = {};
    for (const k of wanted) {
      const v = fields[k]?.trim();
      if (v) clean[k] = k === "currency" ? v.toUpperCase() : k === "amount" ? v.replace(/[,\s]/g, "") : v;
      else if (k !== "reason") return setError(t(kind === "money_transfer" ? "check.missing" : "check.missingOther"));
    }
    setBusy(true);
    try {
      const { hash } = await device.check(id!, { type: kind, fields: clean, channel });
      mark("relay accepted");
      nav.replace({ name: "result", hash });
    } catch (e) {
      if (e instanceof ReallyYouError && (e.code === "bad_field" || e.code === "bad_message")) setError(t("check.badField"));
      else if (e instanceof ReallyYouError && e.code !== "link_not_verified") nav.replace({ name: "result", hash: device.checks[0]!.hash });
      else setError(explain(e));
      setBusy(false);
    }
  };

  if (!who) {
    return (
      <Screen title={t("check.who")}>
        <List>{usable.map((l) => <Item key={l.id} label={l.name} onPress={() => setId(l.id)} testID={`who-${l.name}`} />)}</List>
      </Screen>
    );
  }
  if (!type) {
    return (
      <Screen title={t("check.what")}>
        <List>{TYPES.map((x) => <Item key={x} label={t(`check.type.${x}` as Key)} disabled={busy} onPress={() => setType(x)} testID={`type-${x}`} />)}</List>
      </Screen>
    );
  }
  return (
    <Screen title={t(`check.type.${type}` as Key)}>
      {[...FIELDS[type], ...(type === "presence" ? [] : [["reason", "check.reason"] as [keyof RequestFields, Key]])].map(([k, label]) => (
        <Field key={k} label={t(label)} value={fields[k] ?? ""} testID={`field-${k}`} onChangeText={(v) => setFields((f) => ({ ...f, [k]: v }))}
          keyboardType={k === "amount" ? "decimal-pad" : "default"} autoCapitalize={k === "currency" ? "characters" : "sentences"} maxLength={k === "currency" ? 5 : 100} />
      ))}
      <P bold>{t("check.how")}</P>
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {CHANNELS.filter((c) => !["slack", "web", "in_person"].includes(c)).map((c) => (
          <Choice key={c} chosen={c === channel} label={t(`channel.${c}` as Key)} onPress={() => setChannel(c)} />
        ))}
      </View>
      {error && <Notice tone="no">{error}</Notice>}
      <Button kind="yes" label={t("check.send", { name: who.name })} disabled={busy} onPress={() => void send(type)} testID="send" />
    </Screen>
  );
}

export function ResultScreen({ hash }: { hash: string }) {
  const { device, nameOf } = useSession();
  const nav = useNav();
  const now = useTick();
  const c = device.checks.find((x) => x.hash === hash);
  if (!c) return <Screen><P>{t("error.generic")}</P></Screen>;
  const name = nameOf(c.linkId);
  const left = Math.max(0, c.request.expires_at - now);
  const tone = { waiting: color.wait, confirmed: color.yes, denied: color.no, no_answer: color.wait, send_failed: color.wait }[c.status];
  const icon = ({ waiting: "wait", confirmed: "tick", denied: "cross", no_answer: "wait", send_failed: "wait" } as const)[c.status];
  return (
    <Screen tone={tone} icon={icon} title={t(`result.${c.status}` as Key, { name })}>
      <View accessibilityLiveRegion="assertive" testID={`status-${c.status}`}><P tone="#FFFFFF">{t(`result.${c.status}Body` as Key, { name })}</P></View>
      {c.status === "waiting" && <P tone="#FFFFFF" bold>{t("result.left", { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` })}</P>}
      <P tone="#FFFFFF" bold>{t("result.you")}</P>
      <Rows rows={rows(c.request)} />
      {(c.status === "confirmed" || c.status === "denied") && <Button kind="plain" label={t("result.receipt")} onPress={() => nav.go({ name: "receipt", hash })} testID="receipt" />}
      {(c.status === "no_answer" || c.status === "send_failed") && (
        <>
          <Button kind="plain" label={t("result.again")} onPress={() => nav.replace({ name: "check", id: c.linkId })} />
          <Button kind="plain" label={t("contact.words")} onPress={() => nav.go({ name: "words", id: c.linkId })} />
        </>
      )}
      {c.status !== "waiting" && <Button kind="plain" label={t("done")} onPress={nav.home} testID="done" />}
    </Screen>
  );
}
