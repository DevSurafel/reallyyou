import { AtkinsonHyperlegibleNext_400Regular } from "@expo-google-fonts/atkinson-hyperlegible-next/400Regular";
import { AtkinsonHyperlegibleNext_600SemiBold } from "@expo-google-fonts/atkinson-hyperlegible-next/600SemiBold";
import { AtkinsonHyperlegibleNext_700Bold } from "@expo-google-fonts/atkinson-hyperlegible-next/700Bold";
import { useFonts } from "expo-font";
import * as Linking from "expo-linking";
import { useEffect } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "./i18n";
import { NavProvider, useNav } from "./nav";
import { isPreview } from "./platform/keys";
import { BackupScreen, FamilyScreen, SettingsScreen } from "./screens/Settings";
import { CheckScreen, ResultScreen } from "./screens/Check";
import { ContactScreen, ContactsScreen, HomeScreen, WelcomeScreen } from "./screens/Home";
import { IncomingScreen } from "./screens/Incoming";
import { CodeScreen, OfferScreen, PairScreen, PasteScreen, ScanScreen } from "./screens/Pair";
import { ReceiptScreen, ReceiptsScreen } from "./screens/Receipts";
import { WordsScreen } from "./screens/Words";
import { SessionProvider, useSession } from "./session";
import { color, Notice, P } from "./ui";

export function App() {
  return (
    <SafeAreaProvider>
      <NavProvider>
        <SessionProvider>
          <Router />
        </SessionProvider>
      </NavProvider>
    </SafeAreaProvider>
  );
}

export function Router() {
  const { phase, notice, setNotice, online } = useSession();
  const { route, go } = useNav();
  const inset = useSafeAreaInsets();
  const [fonts, fontError] = useFonts({ AtkinsonHyperlegibleNext_400Regular, AtkinsonHyperlegibleNext_600SemiBold, AtkinsonHyperlegibleNext_700Bold });
  const url = Linking.useLinkingURL();
  useEffect(() => {
    if (phase === "ready" && url?.startsWith("reallyyou://pair?o=")) go({ name: "paste", who: "", uri: url });
  }, [url, phase, go]);

  // A font that does not load must not stop anyone from answering: the system font takes over.
  if (phase === "loading" || !(fonts || fontError)) return <View style={{ flex: 1, justifyContent: "center" }}><ActivityIndicator size="large" color={color.brand} /></View>;
  return (
    <View style={{ flex: 1, backgroundColor: color.page }}>
      {isPreview && <View style={{ backgroundColor: color.ink, padding: 6, paddingTop: inset.top + 6 }}><P small tone="#FFFFFF">{t("preview")}</P></View>}
      {phase === "new" ? <WelcomeScreen /> : <Current route={route} />}
      {(notice || (phase === "ready" && !online)) && (
        <View style={{ padding: 12, paddingBottom: inset.bottom + 12 }}>
          <Pressable accessibilityRole="button" accessibilityHint={t("close")} onPress={() => setNotice(null)}>
            <Notice>{notice ?? t("offline")}</Notice>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function Current({ route: r }: { route: ReturnType<typeof useNav>["route"] }) {
  switch (r.name) {
    case "home": return <HomeScreen />;
    case "contacts": return <ContactsScreen />;
    case "contact": return <ContactScreen id={r.id} />;
    case "pair": return <PairScreen initial={r.name0} replaces={r.replaces} />;
    case "offer": return <OfferScreen {...r} />;
    case "scan": return <ScanScreen {...r} />;
    case "paste": return <PasteScreen {...r} />;
    case "code": return <CodeScreen id={r.id} />;
    case "check": return <CheckScreen id={r.id} />;
    case "result": return <ResultScreen hash={r.hash} />;
    case "incoming": return <IncomingScreen hash={r.hash} />;
    case "words": return <WordsScreen id={r.id} />;
    case "receipts": return <ReceiptsScreen />;
    case "receipt": return <ReceiptScreen hash={r.hash} />;
    case "settings": return <SettingsScreen />;
    case "family": return <FamilyScreen />;
    case "backup": return <BackupScreen />;
  }
}
