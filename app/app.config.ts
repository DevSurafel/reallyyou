import type { ExpoConfig } from "expo/config";
import { existsSync } from "node:fs";

const relayUrl = process.env.REALLYYOU_RELAY_URL ?? "http://10.0.2.2:8080";
const google = "./google-services.json";

const config: ExpoConfig = {
  name: "ReallyYou",
  slug: "reallyyou",
  version: "0.1.0",
  scheme: "reallyyou",
  orientation: "portrait",
  userInterfaceStyle: "light",
  icon: "./assets/icon.png",
  ios: { bundleIdentifier: "org.reallyyou.app", supportsTablet: true, infoPlist: { ITSAppUsesNonExemptEncryption: false } },
  android: {
    package: "org.reallyyou.app",
    allowBackup: false, // the encrypted state is useless on another phone; the app has its own backup
    adaptiveIcon: { foregroundImage: "./assets/adaptive.png", backgroundColor: "#0A4D68" },
    ...(existsSync(google) ? { googleServicesFile: google } : {}),
    blockedPermissions: ["android.permission.RECORD_AUDIO"],
  },
  web: { bundler: "metro", output: "single", favicon: "./assets/icon.png" },
  plugins: [
    ["expo-camera", { cameraPermission: "ReallyYou uses the camera only to scan pairing codes.", recordAudioAndroid: false }],
    "expo-secure-store", "expo-localization",
    ["expo-notifications", { color: "#0A4D68", defaultChannel: "checks" }],
    // Plain HTTP is allowed only when the build itself points at an http:// relay (local development and tests).
    ["expo-build-properties", { android: { usesCleartextTraffic: relayUrl.startsWith("http://") } }],
    "./plugins/face-id.js",
  ],
  extra: { relayUrl, timing: process.env.REALLYYOU_TIMING === "1", apnsPlatform: process.env.REALLYYOU_APNS ?? "apns_sandbox" },
};
export default config;
