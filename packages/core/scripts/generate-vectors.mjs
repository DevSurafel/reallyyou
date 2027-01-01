// Writes spec/test-vectors/*.json. Keys here are public test keys: never use them.
import { mkdirSync, writeFileSync } from "node:fs";
import * as ry from "../dist/index.js";
await ry.ready();
const dir = new URL("../../../spec/test-vectors/", import.meta.url);
mkdirSync(dir, { recursive: true });
const write = (n, o) => writeFileSync(new URL(n + ".json", dir), JSON.stringify(o, null, 2) + "\n");
const fill = (b, n = 32) => new Uint8Array(n).fill(b);
const seq = (start, n = 32) => Uint8Array.from({ length: n }, (_, i) => (start + i) & 255);
const T = 1766480000;
const alice = new ry.SoftwareSigner("p256", seq(1)), bob = new ry.SoftwareSigner("ed25519", seq(64)), carol = new ry.SoftwareSigner("p256", seq(128));
const fp = (s) => ry.fingerprint(s.publicKey);
const key = (s, seed) => ({ secret: ry.b64u(seq(seed)), public: s.publicKey, fingerprint: fp(s) });
write("keys", { note: "Public test keys. Never use them for anything else.", alice: key(alice, 1), bob: key(bob, 64), carol: key(carol, 128) });

const offer = ry.createOffer("in_person", alice.publicKey, { relay: "https://relay.example", mailbox: ry.b64u(fill(0xa1)) }, T,
  { na: fill(0x11), ps: fill(0x22), ek: fill(0x33) });
const acc = await ry.acceptOffer(offer.offer, bob, { relay: "https://relay.example", mailbox: ry.b64u(fill(0xb1)) }, T + 5, { nb: fill(0x44), ek: fill(0x55) });
const conf = await ry.confirmAccept(offer, acc.message, alice, T + 6);
const link = conf.result;
const shared = ry.x25519(offer.ek.sk, acc.state.ek.pk);
write("pairing", {
  now: T, na: offer.na, alice_ek: offer.ek, bob_ek: acc.state.ek,
  offer: offer.offer, offer_jcs: ry.jcs(offer.offer), offer_uri: ry.offerToUri(offer.offer), offer_hash: ry.offerHash(offer.offer),
  accept: acc.message, accept_hash: ry.acceptHash(acc.message.body), confirm: conf.message,
  shared_x25519: ry.b64u(shared), transcript: ry.taggedHash("pair-transcript", ry.jcs({ offer_hash: ry.offerHash(offer.offer), accept_hash: ry.acceptHash(acc.message.body), na: offer.na })),
  link_secret: link.secret, link_id: link.linkId, safety_code: link.safetyCode,
  message_key_alice: ry.b64u(ry.messageKey(link.secret, fp(alice))), message_key_bob: ry.b64u(ry.messageKey(link.secret, fp(bob))),
  sealed_accept: ry.b64u(ry.sealMessage(offer.ek.pk, { t: "pair_accept", ...acc.message })),
  sealed_confirm: ry.b64u(ry.sealMessage(acc.state.ek.pk, { t: "pair_confirm", ...conf.message })),
  sealed_key_change: ry.b64u(ry.sealMessage(acc.state.ek.pk, { t: "key_change", link_id: link.linkId, new_ik: carol.publicKey })),
});

const drafts = [
  { type: "money_transfer", channel: "phone_call", fields: { amount: "2500", currency: "USD", payee: "account ending 4471", reason: "rent" } },
  { type: "money_transfer", channel: "slack", fields: { amount: "48000.50", currency: "USD", payee: "ACME", reason: "invoice 1182", requested_by: "Dana" }, ttl: 1800 },
  { type: "share_code", channel: "whatsapp", fields: {} },
  { type: "access_change", channel: "email", fields: { target: "payroll admin" } },
  { type: "bank_detail_change", channel: "email", fields: { payee: "ACME", new_details: "IBAN ending 9921" } },
  { type: "presence", channel: "video_call", fields: {} },
  { type: "other", channel: "other", fields: { detail: "家賃 alquiler إيجار \"quoted\" \\ é 😀" } },
];
const requests = [];
for (const [i, d] of drafts.entries()) {
  const r = ry.buildRequest(d, fp(alice), fp(bob), T + 100, seq(200 + i));
  const s = await ry.signAnswer(r, i % 2 ? "no" : "yes", bob, T + 130);
  requests.push({ request: r, jcs: ry.jcs(r), hash: ry.requestHash(r), answer_message: ry.answerMessage(s.answer), signed_answer: s });
}
const back = ry.buildRequest(drafts[0], fp(bob), fp(alice), T + 100, seq(220));
const p256Answer = await ry.signAnswer(back, "yes", alice, T + 130);
requests.push({ request: back, jcs: ry.jcs(back), hash: ry.requestHash(back), answer_message: ry.answerMessage(p256Answer.answer), signed_answer: p256Answer });
write("requests", { asked_keys: "bob for asked == bob.fingerprint, alice otherwise", cases: requests });

const [r0] = requests;
const env = (from, m, n) => ({ sender: from === alice ? "alice" : "bob", nonce: ry.b64u(fill(n, 24)), message: m, blob: ry.b64u(ry.sealLinkMessage(link.secret, link.linkId, fp(from), m, fill(n, 24))) });
write("envelopes", { link_secret: link.secret, link_id: link.linkId, blob_bytes: ry.BLOB_BYTES, cases: [
  env(alice, { t: "check_request", request: r0.request }, 1), env(bob, { t: "check_answer", ...r0.signed_answer }, 2),
  env(bob, { t: "impersonation_report", request_hash: r0.hash, at: T + 140 }, 3)] });

write("words", { link_secret: link.secret, step: ry.WORD_STEP, cases: [0, 59, 60, T, T + 60, 4102444800].flatMap((t) =>
  [alice, bob].map((s) => ({ time: t, speaker: fp(s), words: ry.wordsAt(link.secret, fp(s), t) }))) });

const receipt = ry.buildReceipt(r0.request, r0.signed_answer, bob.publicKey, T + 131);
write("receipts", { cases: [receipt, ry.buildReceipt(back, p256Answer, alice.publicKey, T + 131)] });

const mut = (f) => { const x = structuredClone(receipt); f(x); return x; };
const highS = (() => { // same signature with s replaced by n - s
  const n = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n, b = ry.unb64u(p256Answer.sig), hex = Buffer.from(b).toString("hex");
  const s = (n - BigInt("0x" + hex.slice(64))).toString(16).padStart(64, "0");
  return Buffer.from(hex.slice(0, 64) + s, "hex").toString("base64url");
})();
const bad = [
  ["amount changed", mut((x) => { x.request.fields.amount = "250000"; }), "wrong_request"],
  ["payee changed", mut((x) => { x.request.fields.payee = "account ending 4472"; }), "wrong_request"],
  ["expiry extended", mut((x) => { x.request.expires_at += 1; }), "wrong_request"],
  ["answer from another request", { ...receipt, answer: requests[2].signed_answer.answer, sig: requests[2].signed_answer.sig }, "wrong_request"],
  ["wrong key", { ...receipt, asked_key: carol.publicKey }, "bad_key"],
  ["answer time changed", mut((x) => { x.answer.answered_at += 1; }), "bad_signature"],
  ["signature bit flipped", mut((x) => { x.sig = (x.sig[0] === "A" ? "B" : "A") + x.sig.slice(1); }), "bad_signature"],
  ["high-s ECDSA signature", { ...ry.buildReceipt(back, p256Answer, alice.publicKey, T + 131), sig: highS }, "bad_signature"],
  ["received after expiry", { ...receipt, received_at: receipt.request.expires_at }, "expired"],
  ["unknown field in request", mut((x) => { x.request.fields.note = "hi"; }), "bad_message"],
  ["bidirectional override in payee", mut((x) => { x.request.fields.payee = "a\u202eb"; }), "bad_field"],
  ["amount with comma", mut((x) => { x.request.fields.amount = "2,500"; }), "bad_field"],
  ["amount in other digits", mut((x) => { x.request.fields.amount = "٢٥"; }), "bad_field"],
  ["zero amount", mut((x) => { x.request.fields.amount = "0.00"; }), "bad_field"],
  ["trailing newline in currency", mut((x) => { x.request.fields.currency = "USD\n"; }), "bad_field"],
  ["lifetime too long", mut((x) => { x.request.expires_at = x.request.created_at + 3601; }), "bad_field"],
  ["padded base64", mut((x) => { x.request.nonce += "="; }), "bad_field"],
  ["wrong version", mut((x) => { x.v = 2; }), "bad_field"],
  ["fractional time", mut((x) => { x.received_at += 0.5; }), "bad_field"],
];
write("invalid-receipts", { cases: bad.map(([name, receipt, error]) => ({ name, receipt, error })) });
console.log("wrote vectors");
