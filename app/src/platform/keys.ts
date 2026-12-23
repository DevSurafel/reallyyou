import { p256DerToWire, p256PointToWire, type Signer, unb64u } from "@reallyyou/core";
import Keys, { type KeyLevel } from "../../modules/reallyyou-keys";

export interface AppSigner extends Signer {
  /** Text on the next system prompt. */
  reason: string;
  readonly level: KeyLevel;
}

export const isPreview = false;
export const isDeviceSecure = (): boolean => Keys.isDeviceSecure();

export async function openSigner(create: boolean): Promise<AppSigner | null> {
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
export const deleteKey = (): Promise<void> => Keys.deleteKey();
