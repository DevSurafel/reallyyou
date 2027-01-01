import { useState } from "react";
import { Text } from "react-native";
import { t } from "../i18n";
import { useSession, useTick } from "../session";
import { Button, color, Field, font, H, Notice, P, Screen } from "../ui";

export function WordsScreen({ id }: { id: string }) {
  const { device, nameOf } = useSession();
  const [spoken, setSpoken] = useState("");
  const [result, setResult] = useState<boolean | null>(null);
  const [reveal, setReveal] = useState(false);
  useTick();
  if (device.links.find((l) => l.id === id)?.status !== "verified") return <Screen><P>{t("trust.key_changed")}</P></Screen>;
  const name = nameOf(id);
  const mine = reveal ? device.myWords(id) : null;
  return (
    <Screen title={t("words.title")}>
      <H>{t("words.checkThem", { name })}</H>
      <P>{t("words.checkThemBody", { name })}</P>
      <Field label={t("words.type")} value={spoken} autoCapitalize="none" onChangeText={(v) => { setSpoken(v); setResult(null); }} testID="spoken" />
      <Button label={t("words.compare")} disabled={!spoken.trim()} onPress={() => setResult(device.checkTheirWords(id, spoken))} testID="compare" />
      {result !== null && (
        <Notice tone={result ? "yes" : "no"}>{`${t(result ? "words.match" : "words.noMatch")}. ${t(result ? "words.matchBody" : "words.noMatchBody", { name })}`}</Notice>
      )}
      <H>{t("words.mine", { name })}</H>
      <Notice>{t("words.mineBody", { name })}</Notice>
      {mine ? (
        <>
          <Text testID="my-words" style={{ fontSize: 32, lineHeight: 44, fontFamily: font.bold, color: color.ink }}>{mine.words.join("\n")}</Text>
          <P small>{t("words.changes", { seconds: mine.secondsLeft })}</P>
        </>
      ) : <Button kind="plain" label={t("words.reveal")} onPress={() => setReveal(true)} testID="reveal" />}
    </Screen>
  );
}
