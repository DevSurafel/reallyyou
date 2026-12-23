import { type BoxKeyPair, type IdentityKey, aeadOpen, aeadSeal, checkIdentityKey, label, sealOpen, sealTo } from "./crypto.js";
import { checkShape, fromUtf8, is, jcs, parseCanonical } from "./encoding.js";
import { fail } from "./errors.js";
import { messageKey, type PairAcceptCore, type PairConfirmCore, type Signed } from "./pairing.js";
import { type CheckRequest, parseAnswer, parseRequest, type SignedAnswer } from "./request.js";

/** Messages between paired devices. */
export type LinkMessage =
  | { t: "check_request"; request: CheckRequest }
  | ({ t: "check_answer" } & SignedAnswer)
  | { t: "impersonation_report"; request_hash: string; at: number };

/** Messages sealed to a one-time or old encryption key. */
export type SealedMessage =
  | ({ t: "pair_accept" } & Signed<PairAcceptCore>)
  | ({ t: "pair_confirm" } & Signed<PairConfirmCore>)
  | { t: "key_change"; link_id: string; new_ik: IdentityKey };

const aad = (linkId: string) => label("message") + linkId;

export const sealLinkMessage = (secret: string, linkId: string, senderFp: string, m: LinkMessage, nonce?: Uint8Array): Uint8Array =>
  aeadSeal(messageKey(secret, senderFp), aad(linkId), jcs(m), nonce);

export function openLinkMessage(secret: string, linkId: string, senderFp: string, blob: Uint8Array): LinkMessage {
  const o = parseCanonical(fromUtf8(aeadOpen(messageKey(secret, senderFp), aad(linkId), blob)));
  switch (o.t) {
    case "check_request":
      checkShape(o, { t: is.value("check_request"), request: is.object });
      parseRequest(o.request);
      break;
    case "check_answer":
      checkShape(o, { t: is.value("check_answer"), answer: is.object, sig: is.bytes(64) });
      parseAnswer(o.answer);
      break;
    case "impersonation_report":
      checkShape(o, { t: is.value("impersonation_report"), request_hash: is.bytes(32), at: is.time });
      break;
    default:
      fail("bad_message", "unknown message type");
  }
  return o as unknown as LinkMessage;
}

export const sealMessage = (pk: string, m: SealedMessage): Uint8Array => sealTo(pk, jcs(m));
export function openSealed(kp: BoxKeyPair, blob: Uint8Array): SealedMessage {
  const o = parseCanonical(fromUtf8(sealOpen(kp, blob)));
  switch (o.t) {
    case "pair_accept":
    case "pair_confirm":
      checkShape(o, { t: is.value(o.t), body: is.object, sig: is.bytes(64) });
      break;
    case "key_change":
      checkShape(o, { t: is.value("key_change"), link_id: is.bytes(16), new_ik: is.object });
      checkIdentityKey(o.new_ik);
      break;
    default:
      fail("bad_message", "unknown message type");
  }
  return o as unknown as SealedMessage;
}
