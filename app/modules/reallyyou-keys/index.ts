import { requireOptionalNativeModule } from "expo";

export type KeyLevel = "strongbox" | "tee" | "secure_enclave" | "software";
/** "biometric": only the face or fingerprints enrolled when the key was made. "any": also the phone's PIN or passcode. */
export type KeyLock = "biometric" | "any";
export interface KeyInfo { publicKey: string; level: KeyLevel; lock: KeyLock }

/** The device identity key: P-256, made and kept in the platform keystore, unlocked for each signature by biometrics or screen lock. */
export interface ReallyYouKeysModule {
  isDeviceSecure(): boolean;
  canUseBiometrics(): boolean;
  /** Uncompressed public point in base64url, or null when there is no key. */
  getKey(): Promise<KeyInfo | null>;
  /** Replaces any existing key. */
  createKey(biometricOnly: boolean): Promise<KeyInfo>;
  deleteKey(): Promise<void>;
  /** Shows the system prompt, then returns a DER ECDSA-SHA256 signature in base64url. */
  sign(message: string, title: string): Promise<string>;
}
/** null in Expo Go, which cannot load it. */
export default requireOptionalNativeModule<ReallyYouKeysModule>("ReallyYouKeys");
