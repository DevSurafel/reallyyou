import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import * as ry from "../src/index.js";

const load = (n: string) => JSON.parse(readFileSync(new URL(`../../../spec/test-vectors/${n}.json`, import.meta.url), "utf8"));
const keys = load("keys"), p = load("pairing");
const signer = (n: string) => new ry.SoftwareSigner(keys[n].public.alg, ry.unb64u(keys[n].secret));
beforeAll(() => ry.ready());

describe("test vectors", () => {
  it("keys", () => {
    for (const n of ["alice", "bob", "carol"]) {
      expect(signer(n).publicKey).toEqual(keys[n].public);
      expect(ry.fingerprint(keys[n].public)).toBe(keys[n].fingerprint);
    }
  });
  it("pairing", async () => {
    expect(ry.jcs(p.offer)).toBe(p.offer_jcs);
    expect(ry.offerFromUri(p.offer_uri, p.now)).toEqual(p.offer);
    expect(ry.offerHash(p.offer)).toBe(p.offer_hash);
    expect(ry.commitment(p.na)).toBe(p.offer.commit);
    const c = await ry.confirmAccept({ offer: p.offer, na: p.na, ek: p.alice_ek }, p.accept, signer("alice"), p.now);
    expect(c.message).toEqual(p.confirm);
    const b = ry.completeAccept({ offer: p.offer, accept: p.accept.body, ek: p.bob_ek }, p.confirm);
    for (const r of [c.result, b]) expect(r).toMatchObject({ secret: p.link_secret, linkId: p.link_id, safetyCode: p.safety_code });
    expect(ry.b64u(ry.messageKey(p.link_secret, keys.alice.fingerprint))).toBe(p.message_key_alice);
    expect(ry.openSealed(p.alice_ek, ry.unb64u(p.sealed_accept))).toEqual({ t: "pair_accept", ...p.accept });
    expect(ry.openSealed(p.bob_ek, ry.unb64u(p.sealed_confirm))).toEqual({ t: "pair_confirm", ...p.confirm });
    expect(ry.openSealed(p.bob_ek, ry.unb64u(p.sealed_key_change)).t).toBe("key_change");
  });
  it("requests and answers", async () => {
    for (const c of load("requests").cases) {
      const who = c.request.asked === keys.bob.fingerprint ? "bob" : "alice";
      expect(ry.jcs(ry.parseRequest(c.request))).toBe(c.jcs);
      expect(ry.requestHash(c.request)).toBe(c.hash);
      expect(ry.answerMessage(c.signed_answer.answer)).toBe(c.answer_message);
      expect(ry.verifyAnswer(c.request, c.signed_answer, keys[who].public)).toBe(c.signed_answer.answer.answer);
      expect(await signer(who).sign(c.answer_message)).toBe(c.signed_answer.sig);
    }
  });
  it("envelopes", () => {
    const e = load("envelopes");
    for (const c of e.cases) {
      expect(ry.unb64u(c.blob)).toHaveLength(e.blob_bytes);
      expect(ry.openLinkMessage(e.link_secret, e.link_id, keys[c.sender].fingerprint, ry.unb64u(c.blob))).toEqual(c.message);
      expect(ry.b64u(ry.sealLinkMessage(e.link_secret, e.link_id, keys[c.sender].fingerprint, c.message, ry.unb64u(c.nonce)))).toBe(c.blob);
    }
  });
  it("words", () => {
    const w = load("words");
    for (const c of w.cases) expect(ry.wordsAt(w.link_secret, c.speaker, c.time, w.step)).toEqual(c.words);
  });
  it("receipts", () => {
    for (const r of load("receipts").cases) expect(ry.verifyReceipt(r).answer).toBe("yes");
  });
  it.each(load("invalid-receipts").cases.map((c: any) => [c.name, c]))("rejects: %s", (_n, c: any) => {
    expect(() => ry.verifyReceipt(c.receipt)).toThrow(expect.objectContaining({ code: c.error }));
  });
});
