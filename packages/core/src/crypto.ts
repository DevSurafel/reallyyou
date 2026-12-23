import sodiumModule from "libsodium-wrappers";
import { p256 } from "@noble/curves/nist.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";
import { hmac } from "@noble/hashes/hmac.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { b64u, checkShape, is, unb64u, utf8 } from "./encoding.js";
import { fail } from "./errors.js";

const sodium = ((sodiumModule as unknown as { default?: typeof sodiumModule }).default ?? sodiumModule) as typeof sodiumModule;

/** Must resolve before any other function in this package is used. */
export const ready = (): Promise<void> => sodium.ready;

export const VERSION = 1;
/** Label prefix for every hash, signature and key derivation. */
export const label = (name: string): string => `reallyyou/v1/${name}\n`;

export const sha256 = (b: Uint8Array): Uint8Array => nobleSha256(b);
export const taggedHash = (name: string, body: string): string => b64u(sha256(utf8(label(name) + body)));
export const hmacSha256 = (key: Uint8Array, msg: Uint8Array): Uint8Array => hmac(nobleSha256, key, msg);
/** HKDF-SHA256 (RFC 5869). */
export const hkdfSha256 = (ikm: Uint8Array, salt: Uint8Array, info: string, length: number): Uint8Array =>
  hkdf(nobleSha256, ikm, salt, utf8(info), length);

export const randomBytes = (n: number): Uint8Array => sodium.randombytes_buf(n);

export type SigAlg = "p256" | "ed25519";
/** `pk` is base64url: 33-byte SEC1 compressed point for p256, 32 bytes for ed25519. */
export interface IdentityKey { alg: SigAlg; pk: string }

export function checkIdentityKey(k: unknown): asserts k is IdentityKey {
  checkShape(k, { alg: is.oneOf("p256", "ed25519"), pk: (v) => typeof v === "string" }, {}, "identity key");
  const key = k as IdentityKey;
  const raw = unb64u(key.pk, key.alg === "p256" ? 33 : 32);
  try {
    if (key.alg === "p256") p256.Point.fromBytes(raw).assertValidity();
    else {
      const p = ed25519.Point.fromBytes(raw, false);
      if (p.isSmallOrder()) throw new Error("small order");
    }
  } catch {
    fail("bad_key", "invalid public key");
  }
}

export const fingerprint = (k: IdentityKey): string => taggedHash("fingerprint", `${k.alg}\n${k.pk}`);

/** Signs UTF-8 text. A hardware signer shows a biometric or PIN prompt inside `sign`. */
export interface Signer {
  readonly publicKey: IdentityKey;
  sign(message: string): Promise<string>;
}

/** Verifies a 64-byte signature: ECDSA r||s with low s over SHA-256, or Ed25519. */
export function verifySignature(key: IdentityKey, message: string, sig: string): boolean {
  try {
    checkIdentityKey(key);
    const s = unb64u(sig, 64);
    const pk = unb64u(key.pk);
    return key.alg === "p256"
      ? p256.verify(s, utf8(message), pk, { lowS: true, prehash: true, format: "compact" })
      : ed25519.verify(s, utf8(message), pk, { zip215: false });
  } catch {
    return false;
  }
}

/** Converts a DER ECDSA signature (Secure Enclave, Android Keystore) to the wire form. */
export function p256DerToWire(der: Uint8Array): string {
  try {
    const s = p256.Signature.fromBytes(der, "der");
    const low = s.hasHighS() ? new p256.Signature(s.r, p256.Point.Fn.neg(s.s)) : s;
    return b64u(low.toBytes("compact"));
  } catch {
    return fail("bad_signature", "invalid DER signature");
  }
}

/** Converts an uncompressed SEC1 point (65 bytes) to the wire form. */
export function p256PointToWire(point: Uint8Array): string {
  try {
    return b64u(p256.Point.fromBytes(point).toBytes(true));
  } catch {
    return fail("bad_key", "invalid P-256 point");
  }
}

/** Key held in memory. For servers, tests and the demo; phones use the platform keystore. */
export class SoftwareSigner implements Signer {
  readonly publicKey: IdentityKey;
  constructor(readonly alg: SigAlg, private readonly secret: Uint8Array) {
    const pk = alg === "p256" ? p256.getPublicKey(secret, true) : ed25519.getPublicKey(secret);
    this.publicKey = { alg, pk: b64u(pk) };
  }
  static generate(alg: SigAlg = "p256"): SoftwareSigner {
    return new SoftwareSigner(alg, alg === "p256" ? p256.utils.randomSecretKey() : ed25519.utils.randomSecretKey());
  }
  async sign(message: string): Promise<string> {
    const m = utf8(message);
    return b64u(this.alg === "p256" ? p256.sign(m, this.secret, { lowS: true, prehash: true }) : ed25519.sign(m, this.secret));
  }
}

export interface BoxKeyPair { pk: string; sk: string }
export function boxKeyPair(secret?: Uint8Array): BoxKeyPair {
  const sk = secret ?? randomBytes(32);
  return { pk: b64u(sodium.crypto_scalarmult_base(sk)), sk: b64u(sk) };
}

/** X25519. libsodium rejects an all-zero result, so low-order points fail here. */
export function x25519(sk: string, pk: string): Uint8Array {
  try {
    return sodium.crypto_scalarmult(unb64u(sk, 32), unb64u(pk, 32));
  } catch {
    return fail("bad_key", "invalid X25519 public key");
  }
}

/** Every relay blob has exactly this size, so length reveals nothing. */
export const BLOB_BYTES = 2088;
const AEAD_PLAIN = BLOB_BYTES - 24 - 16;
const SEAL_PLAIN = BLOB_BYTES - 48;

function pad(text: string, size: number): Uint8Array {
  const b = utf8(text);
  if (b.length >= size) fail("too_large", "message too large");
  return sodium.pad(b, size);
}
function unpad(b: Uint8Array, size: number): Uint8Array {
  try {
    return sodium.unpad(b, size);
  } catch {
    return fail("decrypt_failed", "bad padding");
  }
}

/** XChaCha20-Poly1305 with a random 24-byte nonce prepended. */
export function aeadSeal(key: Uint8Array, aad: string, text: string, nonce = randomBytes(24)): Uint8Array {
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(pad(text, AEAD_PLAIN), utf8(aad), null, nonce, key);
  const out = new Uint8Array(24 + ct.length);
  out.set(nonce);
  out.set(ct, 24);
  return out;
}
export function aeadOpen(key: Uint8Array, aad: string, blob: Uint8Array): Uint8Array {
  if (blob.length !== BLOB_BYTES) fail("decrypt_failed", "wrong blob size");
  try {
    const p = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, blob.subarray(24), utf8(aad), blob.subarray(0, 24), key);
    return unpad(p, AEAD_PLAIN);
  } catch {
    return fail("decrypt_failed", "decryption failed");
  }
}

/** libsodium sealed box, used before two devices share a key. */
export const sealTo = (pk: string, text: string): Uint8Array => sodium.crypto_box_seal(pad(text, SEAL_PLAIN), unb64u(pk, 32));
export function sealOpen(kp: BoxKeyPair, blob: Uint8Array): Uint8Array {
  if (blob.length !== BLOB_BYTES) fail("decrypt_failed", "wrong blob size");
  try {
    return unpad(sodium.crypto_box_seal_open(blob, unb64u(kp.pk, 32), unb64u(kp.sk, 32)), SEAL_PLAIN);
  } catch {
    return fail("decrypt_failed", "decryption failed");
  }
}

/** Variable-length authenticated encryption for local storage and backups (not a wire format). */
export function secretSeal(key: Uint8Array, aad: string, data: Uint8Array): Uint8Array {
  const nonce = randomBytes(24);
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(data, utf8(aad), null, nonce, key);
  const out = new Uint8Array(24 + ct.length);
  out.set(nonce);
  out.set(ct, 24);
  return out;
}
export function secretOpen(key: Uint8Array, aad: string, blob: Uint8Array): Uint8Array {
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, blob.subarray(24), utf8(aad), blob.subarray(0, 24), key);
  } catch {
    return fail("decrypt_failed", "decryption failed");
  }
}
