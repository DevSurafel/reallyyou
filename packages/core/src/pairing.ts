import {
  type BoxKeyPair, type IdentityKey, type Signer, boxKeyPair, checkIdentityKey, fingerprint, hkdfSha256, label, randomBytes,
  taggedHash, VERSION, verifySignature, x25519,
} from "./crypto.js";
import { b64u, checkShape, fromUtf8, is, jcs, parseCanonical, unb64u, utf8 } from "./encoding.js";
import { fail } from "./errors.js";

export type PairMode = "in_person" | "remote";
export interface PairOffer {
  v: 1; t: "pair_offer"; mode: PairMode; ik: IdentityKey; ek: string; relay: string; mailbox: string;
  commit: string; ps: string; expires_at: number;
}
export interface PairAcceptCore {
  v: 1; t: "pair_accept"; offer_hash: string; ik: IdentityKey; ek: string; relay: string; mailbox: string; nb: string;
}
export interface PairConfirmCore { v: 1; t: "pair_confirm"; accept_hash: string; na: string }
export interface Signed<T> { body: T; sig: string }
export interface Address { relay: string; mailbox: string }

export interface LinkKeys { secret: string; linkId: string; safetyCode: string }
export interface PairResult extends LinkKeys { peerKey: IdentityKey; peerEk: string; peerAddress: Address; mode: PairMode }

export interface OfferState { offer: PairOffer; na: string; ek: BoxKeyPair }
export interface AcceptState { offer: PairOffer; accept: PairAcceptCore; ek: BoxKeyPair }

export const OFFER_TTL: Record<PairMode, number> = { in_person: 600, remote: 86_400 };

export const commitment = (na: string): string => taggedHash("pair-commit", na);
export const offerHash = (o: PairOffer): string => taggedHash("pair-offer", jcs(o));
export const acceptHash = (a: PairAcceptCore): string => taggedHash("pair-accept", jcs(a));

export interface PairRandom { na?: Uint8Array; nb?: Uint8Array; ps?: Uint8Array; ek?: Uint8Array }

export function createOffer(mode: PairMode, ik: IdentityKey, addr: Address, now: number, rnd: PairRandom = {}): OfferState {
  const ek = boxKeyPair(rnd.ek);
  const na = b64u(rnd.na ?? randomBytes(32));
  const offer: PairOffer = {
    v: 1, t: "pair_offer", mode, ik, ek: ek.pk, relay: addr.relay, mailbox: addr.mailbox,
    commit: commitment(na), ps: b64u(rnd.ps ?? randomBytes(32)), expires_at: now + OFFER_TTL[mode],
  };
  checkOffer(offer);
  return { offer, na, ek };
}

function checkOffer(o: unknown): asserts o is PairOffer {
  checkShape(o, {
    v: is.value(VERSION), t: is.value("pair_offer"), mode: is.oneOf("in_person", "remote"), ik: is.object, ek: is.bytes(32),
    relay: is.relayUrl, mailbox: is.bytes(32), commit: is.bytes(32), ps: is.bytes(32), expires_at: is.time,
  }, {}, "pairing offer");
  checkIdentityKey((o as PairOffer).ik);
}

const URI = "reallyyou://pair?o=";
export const offerToUri = (o: PairOffer): string => URI + b64u(utf8(jcs(o)));
export function offerFromUri(uri: string, now: number): PairOffer {
  const s = uri.trim();
  if (!s.startsWith(URI) || s.length > 2000) fail("bad_message", "not a ReallyYou pairing code");
  const o: unknown = parseCanonical(fromUtf8(unb64u(s.slice(URI.length))));
  checkOffer(o);
  if (now >= o.expires_at) fail("expired", "pairing code expired");
  return o;
}

/** The person who scanned the QR code (or opened the invite) answers with their own keys. */
export async function acceptOffer(offer: PairOffer, signer: Signer, addr: Address, now: number, rnd: PairRandom = {}):
Promise<{ state: AcceptState; message: Signed<PairAcceptCore> }> {
  checkOffer(offer);
  if (now >= offer.expires_at) fail("expired", "pairing code expired");
  if (fingerprint(offer.ik) === fingerprint(signer.publicKey)) fail("bad_key", "cannot pair a device with itself");
  const ek = boxKeyPair(rnd.ek);
  const body: PairAcceptCore = {
    v: 1, t: "pair_accept", offer_hash: offerHash(offer), ik: signer.publicKey, ek: ek.pk,
    relay: addr.relay, mailbox: addr.mailbox, nb: b64u(rnd.nb ?? randomBytes(32)),
  };
  return { state: { offer, accept: body, ek }, message: { body, sig: await signer.sign(label("pair-accept") + jcs(body)) } };
}

/** The person who showed the QR code checks the reply and reveals the committed nonce. */
export async function confirmAccept(s: OfferState, msg: Signed<PairAcceptCore>, signer: Signer, now: number):
Promise<{ result: PairResult; message: Signed<PairConfirmCore> }> {
  if (now >= s.offer.expires_at) fail("expired", "pairing code expired");
  const a = msg.body;
  checkShape(a, {
    v: is.value(VERSION), t: is.value("pair_accept"), offer_hash: is.bytes(32), ik: is.object, ek: is.bytes(32),
    relay: is.relayUrl, mailbox: is.bytes(32), nb: is.bytes(32),
  }, {}, "pairing reply");
  checkIdentityKey(a.ik);
  if (a.offer_hash !== offerHash(s.offer)) fail("wrong_request", "reply is for another pairing code");
  if (!verifySignature(a.ik, label("pair-accept") + jcs(a), msg.sig)) fail("bad_signature", "invalid pairing signature");
  if (fingerprint(a.ik) === fingerprint(s.offer.ik)) fail("bad_key", "cannot pair a device with itself");
  const result = finish(s.offer, a, s.na, s.ek.sk, a.ek, a.ik, a);
  const body: PairConfirmCore = { v: 1, t: "pair_confirm", accept_hash: acceptHash(a), na: s.na };
  return { result, message: { body, sig: await signer.sign(label("pair-confirm") + jcs(body)) } };
}

/** The person who scanned checks the commitment and derives the same link. */
export function completeAccept(s: AcceptState, msg: Signed<PairConfirmCore>): PairResult {
  const c = msg.body;
  checkShape(c, { v: is.value(VERSION), t: is.value("pair_confirm"), accept_hash: is.bytes(32), na: is.bytes(32) }, {}, "pairing confirmation");
  if (c.accept_hash !== acceptHash(s.accept)) fail("wrong_request", "confirmation is for another pairing");
  if (!verifySignature(s.offer.ik, label("pair-confirm") + jcs(c), msg.sig)) fail("bad_signature", "invalid pairing signature");
  if (commitment(c.na) !== s.offer.commit) fail("commitment_mismatch", "pairing commitment does not match");
  return finish(s.offer, s.accept, c.na, s.ek.sk, s.offer.ek, s.offer.ik, s.offer);
}

function finish(o: PairOffer, a: PairAcceptCore, na: string, mySk: string, peerEk: string, peerKey: IdentityKey, addr: Address): PairResult {
  const transcript = taggedHash("pair-transcript", jcs({ accept_hash: acceptHash(a), na, offer_hash: offerHash(o) }));
  return {
    ...deriveLink(x25519(mySk, peerEk), transcript), peerKey, peerEk, mode: o.mode,
    peerAddress: { relay: addr.relay, mailbox: addr.mailbox },
  };
}

export function deriveLink(shared: Uint8Array, transcript: string): LinkKeys {
  const th = unb64u(transcript, 32);
  const secret = hkdfSha256(shared, th, label("link-secret"), 32);
  const code = hkdfSha256(th, new Uint8Array(0), label("safety-code"), 8);
  const n = code.reduce((acc, b) => (acc * 256n) + BigInt(b), 0n) % 1_000_000_000n;
  return {
    secret: b64u(secret),
    linkId: b64u(hkdfSha256(secret, new Uint8Array(0), label("link-id"), 16)),
    safetyCode: n.toString().padStart(9, "0").replace(/(\d{3})(?=\d)/g, "$1 "),
  };
}

/** One key per direction, named after the sender. */
export const messageKey = (secret: string, senderFingerprint: string): Uint8Array =>
  hkdfSha256(unb64u(secret, 32), new Uint8Array(0), label("message-key") + senderFingerprint, 32);
