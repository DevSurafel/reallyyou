import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, type TextInputProps, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "./i18n";
import { useNav } from "./nav";

export const color = {
  ink: "#10201B", soft: "#4A5751", line: "#B9C4BF", page: "#FFFFFF", panel: "#EEF3F1",
  brand: "#0A4D68", yes: "#0B6B3A", no: "#B3201E", wait: "#4A5560", warn: "#7A4B00", warnBg: "#FFF1D6", noBg: "#FBE6E5", yesBg: "#E0F2E8",
};

export function Screen({ title, children, back = true, tone, footer }: { title?: string; children: ReactNode; back?: boolean; tone?: string; footer?: ReactNode }) {
  const nav = useNav();
  const inset = useSafeAreaInsets();
  const onTone = tone ? "#FFFFFF" : color.ink;
  return (
    <View style={[s.screen, { paddingTop: inset.top, backgroundColor: tone ?? color.page }]}>
      <StatusBar style={tone ? "light" : "dark"} />
      {back && (
        <Pressable accessibilityRole="button" onPress={nav.back} style={s.back} hitSlop={8} testID="back">
          <Text style={[s.backText, { color: tone ? "#FFFFFF" : color.brand }]}>‹ {t("back")}</Text>
        </Pressable>
      )}
      <ScrollView contentContainerStyle={[s.content, { paddingBottom: inset.bottom + 32 }]} keyboardShouldPersistTaps="handled">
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
  back: { paddingHorizontal: 20, paddingVertical: 14, alignSelf: "flex-start" },
  backText: { fontSize: 19, fontWeight: "600" },
  content: { paddingHorizontal: 20, paddingTop: 8, gap: 16, maxWidth: 640, width: "100%", alignSelf: "center" },
  title: { fontSize: 32, lineHeight: 39, fontWeight: "700", letterSpacing: -0.4 },
  h: { fontSize: 22, fontWeight: "700", color: color.ink, marginTop: 8 },
  p: { fontSize: 19, lineHeight: 27, color: color.ink },
  small: { fontSize: 16, lineHeight: 23, color: color.soft },
  bold: { fontWeight: "700" },
  button: { minHeight: 60, borderRadius: 12, paddingHorizontal: 20, paddingVertical: 14, justifyContent: "center" },
  plain: { borderWidth: 2, borderColor: color.brand, backgroundColor: color.page },
  huge: { minHeight: 150 },
  buttonText: { color: "#FFFFFF", fontSize: 21, fontWeight: "700" },
  hugeText: { fontSize: 31, lineHeight: 38 },
  buttonHint: { color: "#FFFFFF", fontSize: 17, marginTop: 4, lineHeight: 23 },
  field: { gap: 6 },
  label: { fontSize: 18, fontWeight: "600", color: color.ink },
  input: { borderWidth: 2, borderColor: color.line, borderRadius: 10, minHeight: 56, paddingHorizontal: 14, paddingVertical: 10, fontSize: 20, color: color.ink, backgroundColor: "#FFFFFF" },
  notice: { borderWidth: 2, borderRadius: 10, padding: 14 },
  panel: { backgroundColor: color.panel, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 6 },
  row: { paddingVertical: 10, gap: 2 },
  rowKey: { fontSize: 16, color: color.soft },
  rowValue: { fontSize: 21, lineHeight: 28, color: color.ink, fontWeight: "600" },
});
