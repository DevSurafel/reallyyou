import { b64u, p256DerToWire, p256PointToWire, randomBytes, ready, type Signer, SoftwareSigner, unb64u } from "@reallyyou/core";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as SecureStore from "expo-secure-store";
import NativeKeys, { type KeyLevel, type ReallyYouKeysModule } from "../../modules/reallyyou-keys";

export interface AppSigner extends Signer {
  /** Text on the next system prompt. */
  reason: string;
  readonly level: KeyLevel;
}

/**
 * Expo Go cannot load the keystore module, so there, and only there, an ordinary software key without any prompt is used.
 * A real build without the module is broken and must stop, never fall back.
 */
export const isPreview = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const PREVIEW_KEY = "preview.key";
function native(): ReallyYouKeysModule {
  if (!NativeKeys) throw new Error("the ReallyYouKeys native module is missing from this build");
  return NativeKeys;
}

export const isDeviceSecure = (): boolean => isPreview || native().isDeviceSecure();

async function openPreviewSigner(create: boolean): Promise<AppSigner | null> {
  await ready();
  let secret = await SecureStore.getItemAsync(PREVIEW_KEY);
  if (!secret && create) {
    secret = b64u(randomBytes(32));
    await SecureStore.setItemAsync(PREVIEW_KEY, secret);
  }
  if (!secret) return null;
  const s = new SoftwareSigner("p256", unb64u(secret, 32));
  return { reason: "", level: "software", publicKey: s.publicKey, sign: (m) => s.sign(m) };
}

export async function openSigner(create: boolean): Promise<AppSigner | null> {
  if (isPreview) return openPreviewSigner(create);
  const Keys = native();
  const info = (await Keys.getKey()) ?? (create ? await Keys.createKey() : null);
  if (!info) return null;
  const signer: AppSigner = {
    reason: "ReallyYou",
    level: info.level,
    publicKey: { alg: "p256", pk: p256PointToWire(unb64u(info.publicKey)) },
    sign: async (m) => p256DerToWire(unb64u(await Keys.sign(m, signer.reason))),
  };
  return signer;
}
export const deleteKey = (): Promise<void> => (isPreview ? SecureStore.deleteItemAsync(PREVIEW_KEY) : native().deleteKey());
