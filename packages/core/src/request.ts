import { type IdentityKey, type Signer, checkIdentityKey, fingerprint, label, randomBytes, taggedHash, VERSION, verifySignature } from "./crypto.js";
import { b64u, checkShape, is, jcs, utf8 } from "./encoding.js";
import { fail } from "./errors.js";

export const REQUEST_TYPES = ["money_transfer", "share_code", "access_change", "bank_detail_change", "presence", "other"] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];
export const CHANNELS = ["phone_call", "video_call", "whatsapp", "telegram", "sms", "email", "slack", "in_person", "web", "other"] as const;
export type Channel = (typeof CHANNELS)[number];

/** All values are strings so that amounts are never rounded. */
export interface RequestFields {
  amount?: string; currency?: string; payee?: string; target?: string; new_details?: string;
  detail?: string; reason?: string; requested_by?: string;
}
export interface CheckRequest {
  v: 1; t: "request"; type: RequestType; fields: RequestFields; channel: Channel;
  asker: string; asked: string; nonce: string; created_at: number; expires_at: number;
}
export interface CheckAnswer {
  v: 1; t: "answer"; request_hash: string; answer: "yes" | "no"; asker: string; asked: string; answered_at: number;
}
export interface SignedAnswer { answer: CheckAnswer; sig: string }

export const DEFAULT_TTL = 600;
export const MAX_TTL = 3600;
/** How far ahead of ours the other phone's clock may be. */
export const CLOCK_SKEW = 120;

// Control characters and bidirectional overrides could make the approver see something else than what is signed.
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
const text = (max: number) => (v: unknown): boolean =>
  typeof v === "string" && v.length > 0 && v.trim() === v && !UNSAFE_TEXT.test(v) && utf8(v).length <= max;
const FIELD_CHECKS: Record<keyof RequestFields, (v: unknown) => boolean> = {
  amount: (v) => typeof v === "string" && /^(0|[1-9][0-9]{0,14})(\.[0-9]{1,8})?$/.test(v) && /[1-9]/.test(v),
  currency: (v) => typeof v === "string" && /^[A-Z]{3,5}$/.test(v),
  payee: text(200), target: text(200), new_details: text(200), detail: text(300), reason: text(300), requested_by: text(100),
};
const REQUIRED: Record<RequestType, (keyof RequestFields)[]> = {
  money_transfer: ["amount", "currency", "payee"],
  share_code: [], access_change: ["target"], bank_detail_change: ["payee", "new_details"], presence: [], other: ["detail"],
};
const COMMON: (keyof RequestFields)[] = ["reason", "requested_by"];

export function checkFields(type: RequestType, fields: unknown): asserts fields is RequestFields {
  if (!REQUEST_TYPES.includes(type)) fail("bad_field", "unknown request type");
  const pick = (ks: (keyof RequestFields)[]) => Object.fromEntries(ks.map((k) => [k, FIELD_CHECKS[k]]));
  checkShape(fields, pick(REQUIRED[type]), pick(COMMON), "request fields");
}

export function parseRequest(o: unknown): CheckRequest {
  checkShape(o, {
    v: is.value(VERSION), t: is.value("request"), type: is.oneOf(...REQUEST_TYPES), fields: is.object, channel: is.oneOf(...CHANNELS),
    asker: is.bytes(32), asked: is.bytes(32), nonce: is.bytes(32), created_at: is.time, expires_at: is.time,
  }, {}, "request");
  const r = o as CheckRequest;
  checkFields(r.type, r.fields);
  const ttl = r.expires_at - r.created_at;
  if (ttl < 1 || ttl > MAX_TTL) fail("bad_field", "invalid lifetime");
  return r;
}

export interface RequestDraft { type: RequestType; fields?: RequestFields; channel?: Channel; ttl?: number }

export function buildRequest(d: RequestDraft, asker: string, asked: string, now: number, nonce = randomBytes(32)): CheckRequest {
  return parseRequest({
    v: 1, t: "request", type: d.type, fields: d.fields ?? {}, channel: d.channel ?? "other",
    asker, asked, nonce: b64u(nonce), created_at: now, expires_at: now + (d.ttl ?? DEFAULT_TTL),
  });
}

export const requestHash = (r: CheckRequest): string => taggedHash("request", jcs(r));
export const answerMessage = (a: CheckAnswer): string => label("answer") + jcs(a);

/** Time rules applied by the person being asked, on receipt and again when answering. */
export function checkFresh(r: CheckRequest, now: number): void {
  if (now >= r.expires_at) fail("expired", "request expired");
  if (r.created_at > now + CLOCK_SKEW) fail("not_yet_valid", "request is from the future");
}

export async function signAnswer(r: CheckRequest, answer: "yes" | "no", signer: Signer, now: number): Promise<SignedAnswer> {
  if (fingerprint(signer.publicKey) !== r.asked) fail("wrong_link", "request is for another device");
  checkFresh(r, now);
  const a: CheckAnswer = { v: 1, t: "answer", request_hash: requestHash(r), answer, asker: r.asker, asked: r.asked, answered_at: now };
  return { answer: a, sig: await signer.sign(answerMessage(a)) };
}

export function parseAnswer(o: unknown): CheckAnswer {
  checkShape(o, {
    v: is.value(VERSION), t: is.value("answer"), request_hash: is.bytes(32), answer: is.oneOf("yes", "no"),
    asker: is.bytes(32), asked: is.bytes(32), answered_at: is.time,
  }, {}, "answer");
  return o as CheckAnswer;
}

/** The asker's check. Returns only if `key` signed this answer to exactly this request. */
export function verifyAnswer(r: CheckRequest, s: SignedAnswer, key: IdentityKey): "yes" | "no" {
  parseRequest(r);
  checkIdentityKey(key);
  const a = parseAnswer(s.answer);
  if (fingerprint(key) !== r.asked) fail("bad_key", "not the paired device's key");
  if (a.request_hash !== requestHash(r)) fail("wrong_request", "answer is for another request");
  if (a.asker !== r.asker || a.asked !== r.asked) fail("wrong_link", "answer is for another link");
  if (!verifySignature(key, answerMessage(a), s.sig)) fail("bad_signature", "invalid signature");
  return a.answer;
}
