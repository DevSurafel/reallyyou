import { requireOptionalNativeModule } from "expo";

export type KeyLevel = "strongbox" | "tee" | "secure_enclave" | "software";
export interface KeyInfo { publicKey: string; level: KeyLevel }

/** The device identity key: P-256, made and kept in the platform keystore, unlocked for each signature by biometrics or screen lock. */
export interface ReallyYouKeysModule {
  isDeviceSecure(): boolean;
  /** Uncompressed public point in base64url, or null when there is no key. */
  getKey(): Promise<KeyInfo | null>;
  createKey(): Promise<KeyInfo>;
  deleteKey(): Promise<void>;
  /** Shows the system prompt, then returns a DER ECDSA-SHA256 signature in base64url. */
  sign(message: string, title: string): Promise<string>;
}
/** null in Expo Go, which cannot load it. */
export default requireOptionalNativeModule<ReallyYouKeysModule>("ReallyYouKeys");
