import { b64u, fromUtf8, randomBytes, ready, secretOpen, secretSeal, type Store, unb64u, utf8 } from "@reallyyou/core";
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";

const AAD = "reallyyou/v1/vault";
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

async function key(): Promise<Uint8Array> {
  const saved = await SecureStore.getItemAsync("vault", OPTIONS);
  if (saved) return unb64u(saved, 32);
  const k = randomBytes(32);
  await SecureStore.setItemAsync("vault", b64u(k), OPTIONS);
  return k;
}

/** Contacts, link secrets and receipts: one encrypted file. Its key is in the Keychain or Android Keystore storage. */
export const vault: Store = {
  async load() {
    await ready();
    const f = new File(Paths.document, "state.bin");
    return f.exists ? fromUtf8(secretOpen(await key(), AAD, await f.bytes())) : null;
  },
  async save(state) {
    // Write beside the file, then swap, so that a crash cannot leave half a file.
    const tmp = new File(Paths.document, "state.tmp");
    await tmp.write(secretSeal(await key(), AAD, utf8(state)));
    await tmp.move(new File(Paths.document, "state.bin"), { overwrite: true });
  },
};

export async function getSetting(name: string): Promise<string | null> {
  return SecureStore.getItemAsync(`set.${name}`, OPTIONS);
}
export async function setSetting(name: string, value: string): Promise<void> {
  await SecureStore.setItemAsync(`set.${name}`, value, OPTIONS);
}
export async function wipe(): Promise<void> {
  const f = new File(Paths.document, "state.bin");
  if (f.exists) f.delete();
  await SecureStore.deleteItemAsync("vault", OPTIONS);
}
