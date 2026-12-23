import { type IdentityKey, checkIdentityKey } from "./crypto.js";
import { checkShape, is } from "./encoding.js";
import { fail } from "./errors.js";
import { type CheckRequest, type SignedAnswer, parseAnswer, parseRequest, verifyAnswer } from "./request.js";

export interface Receipt extends SignedAnswer {
  v: 1; t: "receipt"; request: CheckRequest; asked_key: IdentityKey;
  /** When the asker's device received the answer, by its own clock. Not signed by the other side. */
  received_at: number;
}

export function buildReceipt(request: CheckRequest, s: SignedAnswer, key: IdentityKey, receivedAt: number): Receipt {
  verifyAnswer(request, s, key);
  return { v: 1, t: "receipt", request, answer: s.answer, sig: s.sig, asked_key: key, received_at: receivedAt };
}

/** Checks a receipt with no other data. It proves the key signed, not who holds the key. */
export function verifyReceipt(o: unknown): { receipt: Receipt; answer: "yes" | "no" } {
  checkShape(o, {
    v: is.value(1), t: is.value("receipt"), request: is.object, answer: is.object, sig: is.bytes(64), asked_key: is.object, received_at: is.time,
  }, {}, "receipt");
  const r = o as Receipt;
  parseRequest(r.request);
  parseAnswer(r.answer);
  checkIdentityKey(r.asked_key);
  if (r.received_at >= r.request.expires_at) fail("expired", "answer arrived after the request expired");
  return { receipt: r, answer: verifyAnswer(r.request, r, r.asked_key) };
}
