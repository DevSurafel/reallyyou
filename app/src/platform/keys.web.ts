// Browser preview for development only. The key is an ordinary software key in session storage.
import { b64u, SoftwareSigner, unb64u } from "@reallyyou/core";
import type { AppSigner } from "./keys";

const KEY = "reallyyou.preview.key";
export const isPreview = true;
export const isDeviceSecure = (): boolean => true;
export const canLockToBiometrics = (): boolean => false;
export const replaceSigner = async (): Promise<AppSigner> => { throw new Error("not available in the preview"); };

export async function openSigner(create: boolean): Promise<AppSigner | null> {
  let secret = read();
  if (!secret && create) {
    secret = b64u(globalThis.crypto.getRandomValues(new Uint8Array(32)));
    try {
      sessionStorage.setItem(KEY, secret);
    } catch { /* storage blocked: the key lasts until reload */ }
  }
  if (!secret) return null;
  const s = new SoftwareSigner("p256", unb64u(secret));
  return { reason: "", level: "software", lock: "any", publicKey: s.publicKey, sign: (m) => s.sign(m) };
}
function read(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
export const deleteKey = async (): Promise<void> => {
  try {
    sessionStorage.removeItem(KEY);
  } catch { /* nothing stored */ }
};
