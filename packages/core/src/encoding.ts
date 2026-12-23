import canonicalizeModule from "canonicalize";
import { fail } from "./errors.js";

// `canonicalize` is CommonJS: depending on the bundler the function is the module or its default.
const canonicalize = ((canonicalizeModule as unknown as { default?: unknown }).default ??
  canonicalizeModule) as (v: unknown) => string | undefined;

const enc = new TextEncoder();
export const utf8 = (s: string): Uint8Array => enc.encode(s);

/** Strict UTF-8 decoding. Re-encoding catches engines whose TextDecoder ignores `fatal`. */
export function fromUtf8(b: Uint8Array): string {
  let s: string;
  try {
    s = new TextDecoder("utf-8").decode(b);
  } catch {
    return fail("bad_encoding", "invalid UTF-8");
  }
  if (!equalBytes(utf8(s), b)) fail("bad_encoding", "invalid UTF-8");
  return s;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** base64url without padding (RFC 4648 section 5). */
export function b64u(b: Uint8Array): string {
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    const chars = Math.min(4, b.length - i + 1);
    for (let j = 0; j < chars; j++) out += ALPHABET[(n >> (18 - 6 * j)) & 63];
  }
  return out;
}

/** Strict decoder: rejects padding, other alphabets and non-canonical trailing bits. */
export function unb64u(s: string, length?: number): Uint8Array {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) fail("bad_encoding", "invalid base64url");
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let acc = 0, bits = 0, o = 0;
  for (const ch of s) {
    acc = ((acc << 6) | ALPHABET.indexOf(ch)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
    }
  }
  if ((acc & ((1 << bits) - 1)) !== 0) fail("bad_encoding", "non-canonical base64url");
  if (length !== undefined && out.length !== length) fail("bad_encoding", `expected ${length} bytes`);
  return out;
}

/** RFC 8785 JSON Canonicalization Scheme. Protocol objects hold only strings, integers and objects. */
export function jcs(value: unknown): string {
  assertJcsSafe(value);
  return canonicalize(value) as string;
}

function assertJcsSafe(v: unknown): void {
  if (typeof v === "string") {
    if (/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(v)) fail("bad_encoding", "lone surrogate");
    return;
  }
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v) || Object.is(v, -0)) fail("bad_encoding", "only safe integers are allowed");
    return;
  }
  if (v !== null && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) {
      assertJcsSafe(k);
      assertJcsSafe(x);
    }
    return;
  }
  fail("bad_encoding", "unsupported JSON type");
}

/** Parses JSON and requires it to already be in canonical form, so duplicate keys and odd spellings are rejected. */
export function parseCanonical(text: string): Record<string, unknown> {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    fail("bad_message", "invalid JSON");
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) fail("bad_message", "expected a JSON object");
  if (jcs(v) !== text) fail("bad_message", "JSON is not canonical");
  return v as Record<string, unknown>;
}

export type Shape = Record<string, (v: unknown) => boolean>;

/** Exact-shape check: every required key present and valid, no unknown keys. */
export function checkShape(o: unknown, required: Shape, optional: Shape = {}, what = "message"): void {
  if (o === null || typeof o !== "object" || Array.isArray(o)) fail("bad_message", `${what}: expected an object`);
  const obj = o as Record<string, unknown>;
  for (const k of Object.keys(required)) {
    if (!Object.hasOwn(obj, k)) fail("bad_message", `${what}: missing ${k}`);
  }
  for (const [k, v] of Object.entries(obj)) {
    const check = Object.hasOwn(required, k) ? required[k] : Object.hasOwn(optional, k) ? optional[k] : undefined;
    if (!check) return fail("bad_message", `${what}: unknown field ${k}`);
    if (!check(v)) fail("bad_field", `${what}: invalid ${k}`);
  }
}

export const is = {
  value: (x: unknown) => (v: unknown) => v === x,
  oneOf: (...xs: readonly unknown[]) => (v: unknown) => xs.includes(v),
  bytes: (n: number) => (v: unknown) => {
    try {
      return typeof v === "string" && unb64u(v, n).length === n;
    } catch {
      return false;
    }
  },
  time: (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0,
  object: (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v),
  relayUrl: (v: unknown) => typeof v === "string" && v.length <= 200 && /^https?:\/\/[A-Za-z0-9.\-:[\]]+(\/[A-Za-z0-9._~\-/]*)?$/.test(v),
};
