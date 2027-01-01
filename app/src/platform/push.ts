import type { Device, PushPlatform } from "@reallyyou/core";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

Notifications.setNotificationHandler({
  // The open app fetches the message itself, so a banner over it would only be noise.
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
});

export type PushState = "on" | "denied" | "unavailable";

/** "unavailable" means this build has no Firebase or APNs setup. Checks then arrive only while the app is open. */
export async function enablePush(device: Device, channelName: string): Promise<PushState> {
  // Expo Go's push token belongs to Expo Go, so our relay could not use it.
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return "unavailable";
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("checks", {
        name: channelName, importance: Notifications.AndroidImportance.MAX, lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
    }
    const p = await Notifications.requestPermissionsAsync();
    if (!p.granted) return "denied";
    const t = await Notifications.getDevicePushTokenAsync();
    const platform: PushPlatform = Platform.OS === "ios" ? ((Constants.expoConfig?.extra?.apnsPlatform as PushPlatform) ?? "apns") : "fcm";
    await device.setPush({ platform, token: String(t.data) });
    return "on";
  } catch {
    return "unavailable";
  }
}
