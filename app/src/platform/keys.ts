import { b64u, p256DerToWire, p256PointToWire, randomBytes, ready, type Signer, SoftwareSigner, unb64u } from "@reallyyou/core";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as SecureStore from "expo-secure-store";
import NativeKeys, { type KeyInfo, type KeyLevel, type KeyLock, type ReallyYouKeysModule } from "../../modules/reallyyou-keys";

export interface AppSigner extends Signer {
  /** Text on the next system prompt. */
  reason: string;
  readonly level: KeyLevel;
  readonly lock: KeyLock;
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
  return { reason: "", level: "software", lock: "any", publicKey: s.publicKey, sign: (m) => s.sign(m) };
}

/** Whether a key that the PIN cannot unlock is possible on this phone right now. */
export const canLockToBiometrics = (): boolean => !isPreview && native().canUseBiometrics();

function wrap(info: KeyInfo): AppSigner {
  const signer: AppSigner = {
    reason: "ReallyYou", level: info.level, lock: info.lock,
    publicKey: { alg: "p256", pk: p256PointToWire(unb64u(info.publicKey)) },
    sign: async (m) => p256DerToWire(unb64u(await native().sign(m, signer.reason))),
  };
  return signer;
}
export async function openSigner(create: boolean): Promise<AppSigner | null> {
  if (isPreview) return openPreviewSigner(create);
  const info = (await native().getKey()) ?? (create ? await native().createKey(false) : null);
  return info && wrap(info);
}
/** Throws the old key away. Every contact must be paired again. */
export async function replaceSigner(lock: KeyLock): Promise<AppSigner> {
  if (isPreview) throw new Error("not available in the preview");
  return wrap(await native().createKey(lock === "biometric"));
}
export const deleteKey = (): Promise<void> => (isPreview ? SecureStore.deleteItemAsync(PREVIEW_KEY) : native().deleteKey());
