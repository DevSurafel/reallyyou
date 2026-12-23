import { wordlist } from "@scure/bip39/wordlists/english.js";
import { generateMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { hkdfSha256, hmacSha256, label } from "./crypto.js";
import { fail } from "./errors.js";
import { unb64u } from "./encoding.js";

export const WORD_STEP = 60;
export const WORD_COUNT = 3;

export const wordsKey = (secret: string, speakerFingerprint: string): Uint8Array =>
  hkdfSha256(unb64u(secret, 32), new Uint8Array(0), label("words-key") + speakerFingerprint, 32);

/** Words that `speaker` reads aloud during time step floor(now / step). 11 bits per word. */
export function wordsAt(secret: string, speakerFingerprint: string, now: number, step = WORD_STEP): string[] {
  return wordsForCounter(wordsKey(secret, speakerFingerprint), Math.floor(now / step));
}
export function wordsForCounter(key: Uint8Array, counter: number): string[] {
  const c = new Uint8Array(8);
  new DataView(c.buffer).setBigUint64(0, BigInt(counter));
  const mac = hmacSha256(key, c);
  let bits = 0n;
  for (let i = 0; i < 5; i++) bits = (bits << 8n) | BigInt(mac[i]!);
  return Array.from({ length: WORD_COUNT }, (_, i) => wordlist[Number((bits >> BigInt(40 - 11 * (i + 1))) & 2047n)]!);
}

/** Accepts the current step and one step either side. Input is case-insensitive. */
export function checkWords(secret: string, speakerFingerprint: string, spoken: string, now: number, step = WORD_STEP): boolean {
  const said = spoken.toLowerCase().trim().split(/[\s,]+/).join(" ");
  return [-1, 0, 1].some((d) => wordsAt(secret, speakerFingerprint, now + d * step, step).join(" ") === said);
}

/** Twelve random BIP-39 words (128 bits). Strong enough that no password hashing is needed. */
export const newRecoveryPhrase = (): string => generateMnemonic(wordlist, 128);
export function recoveryKey(phrase: string): Uint8Array {
  let entropy: Uint8Array;
  try {
    entropy = mnemonicToEntropy(phrase.toLowerCase().trim().split(/\s+/).join(" "), wordlist);
  } catch {
    return fail("bad_field", "recovery words are not valid");
  }
  return hkdfSha256(entropy, new Uint8Array(0), label("backup-key"), 32);
}
