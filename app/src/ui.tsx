import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, type TextInputProps, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { t } from "./i18n";
import { useNav } from "./nav";

export const color = {
  ink: "#10201B", soft: "#4A5751", line: "#B9C4BF", page: "#FFFFFF", panel: "#EEF3F1",
  brand: "#0A4D68", yes: "#0B6B3A", no: "#B3201E", wait: "#4A5560", warn: "#7A4B00", warnBg: "#FFF1D6", noBg: "#FBE6E5", yesBg: "#E0F2E8",
};

/** Atkinson Hyperlegible Next: drawn by the Braille Institute so that letters such as I, l and 1 cannot be confused. */
export const font = { regular: "AtkinsonHyperlegibleNext_400Regular", semibold: "AtkinsonHyperlegibleNext_600SemiBold", bold: "AtkinsonHyperlegibleNext_700Bold" };

const ICON = {
  tick: "M4 12.5l5.5 5.5L20 6.5", cross: "M6 6l12 12M18 6L6 18", wait: "M12 6.5V12l4 2.5M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18", more: "M9 5l7 7-7 7", back: "M15 5l-7 7 7 7",
};
export type IconName = keyof typeof ICON;
/** Decoration only: the words beside it always say the same. */
export const Icon = ({ name, size = 24, tone = color.ink }: { name: IconName; size?: number; tone?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
    <Path d={ICON[name]} stroke={tone} strokeWidth={name === "tick" || name === "cross" ? 3.2 : 2.4} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export function Screen({ title, children, back = true, tone, footer, icon }: { title?: string; children: ReactNode; back?: boolean; tone?: string; footer?: ReactNode; icon?: IconName }) {
  const nav = useNav();
  const inset = useSafeAreaInsets();
  const onTone = tone ? "#FFFFFF" : color.ink;
  return (
    <View style={[s.screen, { paddingTop: inset.top, backgroundColor: tone ?? color.page }]}>
      <StatusBar style={tone ? "light" : "dark"} />
      {back && (
        <Pressable accessibilityRole="button" onPress={nav.back} style={s.back} hitSlop={8} testID="back">
          <Icon name="back" size={22} tone={tone ? "#FFFFFF" : color.brand} />
          <Text style={[s.backText, { color: tone ? "#FFFFFF" : color.brand }]}>{t("back")}</Text>
        </Pressable>
      )}
      <ScrollView contentContainerStyle={[s.content, !back && { paddingTop: 20 }, { paddingBottom: inset.bottom + 32 }]} keyboardShouldPersistTaps="handled">
        {icon && <View style={s.icon}><Icon name={icon} size={88} tone="#FFFFFF" /></View>}
        {title && <Text accessibilityRole="header" style={[s.title, { color: onTone }]}>{title}</Text>}
        {children}
      </ScrollView>
      {footer && <View style={[s.footer, { paddingBottom: inset.bottom + 16 }]}>{footer}</View>}
    </View>
  );
}

export const P = ({ children, small, tone, bold }: { children: ReactNode; small?: boolean; tone?: string; bold?: boolean }) => (
  <Text style={[small ? s.small : s.p, tone ? { color: tone } : null, bold ? s.bold : null]}>{children}</Text>
);
export const H = ({ children }: { children: ReactNode }) => <Text accessibilityRole="header" style={s.h}>{children}</Text>;

interface ButtonProps { label: string; hint?: string; onPress: () => void; kind?: "brand" | "yes" | "no" | "plain"; huge?: boolean; half?: boolean; disabled?: boolean; testID?: string }
export function Button({ label, hint, onPress, kind = "brand", huge, half, disabled, testID }: ButtonProps) {
  const plain = kind === "plain";
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={hint ? `${label}. ${hint}` : label} accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} onPress={onPress} testID={testID}
      style={({ pressed }) => [
        s.button, huge && s.huge, half && s.half, plain ? s.plain : { backgroundColor: color[kind as "brand" | "yes" | "no"] }, (pressed || disabled) && { opacity: 0.6 },
      ]}
    >
      <Text style={[s.buttonText, huge && s.hugeText, half && { textAlign: "center" }, plain && { color: color.brand }]}>{label}</Text>
      {hint && <Text style={[s.buttonHint, plain && { color: color.soft }]}>{hint}</Text>}
    </Pressable>
  );
}

/** One line of a menu or a list: quieter than a button, still a full-width target. */
export function Item({ label, hint, onPress, disabled, testID }: { label: string; hint?: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={hint ? `${label}. ${hint}` : label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID}
      style={({ pressed }) => [s.item, pressed && { backgroundColor: color.line }]}>
      <View style={{ flex: 1 }}>
        <Text style={s.itemText}>{label}</Text>
        {hint && <Text style={s.small}>{hint}</Text>}
      </View>
      <Icon name="more" size={22} tone={color.brand} />
    </Pressable>
  );
}
export const List = ({ children }: { children: ReactNode }) => <View style={s.list}>{children}</View>;

/** One of several answers, of which one is always chosen. */
export function Choice({ label, chosen, onPress }: { label: string; chosen: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: chosen }} onPress={onPress} style={[s.choice, chosen && { backgroundColor: color.brand }]}>
      <Text style={[s.choiceText, chosen && { color: "#FFFFFF" }]}>{label}</Text>
    </Pressable>
  );
}

export function Switch({ label, hint, on, onPress, disabled, testID }: { label: string; hint?: string; on: boolean; onPress: () => void; disabled?: boolean; testID?: string }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={hint ? `${label}. ${hint}` : label} accessibilityState={{ checked: on, disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID} style={s.item}>
      <View style={{ flex: 1 }}>
        <Text style={s.itemText}>{label}</Text>
        {hint && <Text style={s.small}>{hint}</Text>}
      </View>
      <View style={[s.track, { backgroundColor: on ? color.brand : color.page, borderColor: on ? color.brand : color.soft }, disabled && { opacity: 0.4 }]}>
        <View style={[s.knob, { backgroundColor: on ? "#FFFFFF" : color.soft, alignSelf: on ? "flex-end" : "flex-start" }]} />
      </View>
    </Pressable>
  );
}

export function Field({ label, ...p }: { label: string } & TextInputProps) {
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput accessibilityLabel={label} style={s.input} placeholderTextColor={color.soft} autoCorrect={false} {...p} />
    </View>
  );
}

export function Notice({ children, tone = "warn" }: { children: ReactNode; tone?: "warn" | "no" | "yes" }) {
  return (
    <View accessibilityRole="alert" style={[s.notice, { backgroundColor: color[`${tone}Bg`], borderColor: color[tone] }]}>
      <Text style={[s.p, { color: color[tone] }]}>{children}</Text>
    </View>
  );
}

export function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <View style={s.panel}>
      {rows.map(([k, v]) => (
        <View key={k} style={s.row} accessible accessibilityLabel={`${k}: ${v}`}>
          <Text style={s.rowKey}>{k}</Text>
          <Text style={s.rowValue} selectable>{v}</Text>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  footer: { flexDirection: "row", gap: 12, paddingHorizontal: 20, paddingTop: 16, borderTopWidth: 2, borderColor: color.line, maxWidth: 640, width: "100%", alignSelf: "center" },
  half: { flex: 1, minHeight: 116 },
  back: { paddingHorizontal: 16, paddingVertical: 14, alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 4 },
  backText: { fontSize: 19, fontFamily: font.semibold },
  content: { paddingHorizontal: 20, paddingTop: 8, gap: 16, maxWidth: 640, width: "100%", alignSelf: "center" },
  title: { fontSize: 33, lineHeight: 39, fontFamily: font.bold, letterSpacing: -0.4 },
  h: { fontSize: 22, fontFamily: font.bold, color: color.ink, marginTop: 8 },
  p: { fontFamily: font.regular, fontSize: 20, lineHeight: 28, color: color.ink },
  small: { fontFamily: font.regular, fontSize: 17, lineHeight: 24, color: color.soft },
  bold: { fontFamily: font.bold },
  button: { minHeight: 60, borderRadius: 12, paddingHorizontal: 20, paddingVertical: 14, justifyContent: "center" },
  plain: { borderWidth: 2, borderColor: color.brand, backgroundColor: color.page },
  huge: { minHeight: 150 },
  buttonText: { color: "#FFFFFF", fontSize: 21, fontFamily: font.bold },
  hugeText: { fontSize: 31, lineHeight: 38 },
  buttonHint: { fontFamily: font.regular, color: "#FFFFFF", fontSize: 18, marginTop: 4, lineHeight: 23 },
  icon: { marginTop: 4, marginBottom: -4, marginLeft: -6 },
  list: { borderTopWidth: 1, borderColor: color.line },
  item: { minHeight: 68, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderColor: color.line },
  itemText: { fontFamily: font.semibold, fontSize: 21, lineHeight: 27, color: color.ink },
  choice: { minHeight: 52, borderRadius: 26, paddingHorizontal: 20, justifyContent: "center", borderWidth: 2, borderColor: color.brand },
  choiceText: { fontFamily: font.semibold, fontSize: 18, color: color.brand },
  track: { width: 60, height: 34, borderRadius: 17, borderWidth: 2, padding: 3, justifyContent: "center" },
  knob: { width: 24, height: 24, borderRadius: 12 },
  field: { gap: 6 },
  label: { fontSize: 18, fontFamily: font.semibold, color: color.ink },
  input: { borderWidth: 2, borderColor: color.line, borderRadius: 10, minHeight: 56, paddingHorizontal: 14, paddingVertical: 10, fontFamily: font.regular, fontSize: 21, color: color.ink, backgroundColor: "#FFFFFF" },
  notice: { borderWidth: 2, borderRadius: 10, padding: 14 },
  panel: { backgroundColor: color.panel, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 6 },
  row: { paddingVertical: 10, gap: 2 },
  rowKey: { fontFamily: font.regular, fontSize: 17, color: color.soft },
  rowValue: { fontSize: 21, lineHeight: 28, color: color.ink, fontFamily: font.semibold },
});
