import { beforeAll, describe, expect, it, vi } from "vitest";
import { p256 } from "@noble/curves/nist.js";
import * as ry from "../src/index.js";
beforeAll(() => ry.ready());
const code = (c: string) => expect.objectContaining({ code: c });

describe("encoding", () => {
  it("round-trips base64url and matches Node", () => {
    for (let n = 0; n < 70; n++) {
      const b = ry.randomBytes(n);
      expect(ry.b64u(b)).toBe(Buffer.from(b).toString("base64url"));
      expect(ry.unb64u(ry.b64u(b))).toEqual(b);
    }
  });
  it("rejects non-canonical input", () => {
    for (const s of ["A", "AB=", "A+", "AB"]) expect(() => ry.unb64u(s)).toThrow(code("bad_encoding"));
    expect(() => ry.unb64u("AA", 2)).toThrow(code("bad_encoding"));
    expect(() => ry.parseCanonical('{"b":1,"a":2}')).toThrow(code("bad_message"));
    expect(() => ry.parseCanonical('{"a":1,"a":1}')).toThrow(code("bad_message"));
    expect(() => ry.parseCanonical("[1]")).toThrow(code("bad_message"));
    expect(() => ry.parseCanonical("{")).toThrow(code("bad_message"));
    expect(() => ry.jcs({ a: 1.5 })).toThrow(code("bad_encoding"));
    expect(() => ry.jcs({ a: null })).toThrow(code("bad_encoding"));
    expect(() => ry.jcs({ a: "\ud800" })).toThrow(code("bad_encoding"));
    expect(() => ry.fromUtf8(new Uint8Array([0xff]))).toThrow(code("bad_encoding"));
  });
});

describe("crypto", () => {
  it("converts keystore signatures and points", () => {
    const sk = p256.utils.randomSecretKey(), msg = "hello", key = { alg: "p256" as const, pk: ry.p256PointToWire(p256.getPublicKey(sk, false)) };
    for (let i = 0; i < 20; i++) {
      const der = p256.sign(ry.utf8(msg + i), sk, { lowS: false, prehash: true, format: "der" });
      expect(ry.verifySignature(key, msg + i, ry.p256DerToWire(der))).toBe(true);
    }
    expect(() => ry.p256DerToWire(new Uint8Array(4))).toThrow(code("bad_signature"));
    expect(() => ry.p256PointToWire(new Uint8Array(65))).toThrow(code("bad_key"));
  });
  it("rejects bad keys", () => {
    const zero = ry.b64u(new Uint8Array(32));
    expect(() => ry.x25519(ry.boxKeyPair().sk, zero)).toThrow(code("bad_key"));
    expect(() => ry.checkIdentityKey({ alg: "ed25519", pk: ry.b64u(new Uint8Array(32).fill(1, 0, 1)) })).toThrow(code("bad_key"));
    expect(() => ry.checkIdentityKey({ alg: "rsa", pk: "" })).toThrow(code("bad_field"));
    expect(ry.verifySignature({ alg: "p256", pk: "x" }, "m", "s")).toBe(false);
  });
  it("limits message size", () => {
    expect(() => ry.aeadSeal(new Uint8Array(32), "", "x".repeat(2048))).toThrow(code("too_large"));
    expect(() => ry.aeadOpen(new Uint8Array(32), "", new Uint8Array(5))).toThrow(code("decrypt_failed"));
    expect(() => ry.sealOpen(ry.boxKeyPair(), new Uint8Array(5))).toThrow(code("decrypt_failed"));
  });
  it("largest allowed request fits in one blob", () => {
    const fp = ry.b64u(new Uint8Array(32)), big = (n: number) => "ሀ".repeat(Math.floor(n / 3));
    const r = ry.buildRequest({ type: "bank_detail_change", fields: { payee: big(200), new_details: big(200), reason: big(300), requested_by: big(100) } }, fp, fp, 1);
    expect(ry.sealLinkMessage(fp, "x", fp, { t: "check_request", request: r })).toHaveLength(ry.BLOB_BYTES);
  });
});

describe("requests", () => {
  const fp = ry.b64u(new Uint8Array(32));
  it("requires the fields of each type", () => {
    expect(() => ry.buildRequest({ type: "money_transfer", fields: { amount: "1" } }, fp, fp, 1)).toThrow(code("bad_message"));
    expect(() => ry.buildRequest({ type: "nope" as any }, fp, fp, 1)).toThrow(code("bad_field"));
    expect(() => ry.buildRequest({ type: "presence", fields: { payee: "x" } }, fp, fp, 1)).toThrow(code("bad_message"));
    expect(() => ry.checkFields("presence", "x")).toThrow(code("bad_message"));
  });
  it("rejects requests from the future", () => {
    const r = ry.buildRequest({ type: "presence" }, fp, fp, 1000);
    expect(() => ry.checkFresh(r, 800)).toThrow(code("not_yet_valid"));
    expect(() => ry.checkFresh(r, 880)).not.toThrow();
  });
});

describe("pairing details", () => {
  it("rejects a wrong commitment, signature or transcript", async () => {
    const a = ry.SoftwareSigner.generate(), b = ry.SoftwareSigner.generate("ed25519"), m = { relay: "http://localhost:8080", mailbox: ry.b64u(ry.randomBytes(32)) };
    const o = ry.createOffer("remote", a.publicKey, m, 0), acc = await ry.acceptOffer(o.offer, b, m, 1);
    const c = await ry.confirmAccept(o, acc.message, a, 2);
    const na = ry.b64u(ry.randomBytes(32)), body = { ...c.message.body, na };
    expect(() => ry.completeAccept(acc.state, { body, sig: c.message.sig })).toThrow(code("bad_signature"));
    const forged = { body, sig: await a.sign("reallyyou/v1/pair-confirm\n" + ry.jcs(body)) };
    expect(() => ry.completeAccept(acc.state, forged)).toThrow(code("commitment_mismatch"));
    expect(() => ry.completeAccept(acc.state, { ...c.message, body: { ...c.message.body, accept_hash: na } })).toThrow(code("wrong_request"));
    const other = ry.createOffer("remote", a.publicKey, m, 0);
    await expect(ry.confirmAccept(other, acc.message, a, 2)).rejects.toMatchObject({ code: "wrong_request" });
    await expect(ry.confirmAccept(o, { ...acc.message, sig: c.message.sig }, a, 2)).rejects.toMatchObject({ code: "bad_signature" });
    await expect(ry.confirmAccept(o, acc.message, a, 90_000)).rejects.toMatchObject({ code: "expired" });
    expect(() => ry.offerFromUri("https://evil.test", 0)).toThrow(code("bad_message"));
  });
});

describe("HttpRelay", () => {
  const box = { relay: "https://r.test/", mailbox: "m", token: "t" };
  const reply = (status: number, body?: unknown) => vi.fn(async (_url: string, _init?: RequestInit) => new Response(body === undefined ? null : JSON.stringify(body), { status }));
  it("speaks the relay API", async () => {
    const id = ry.b64u(new Uint8Array(32));
    expect(await new ry.HttpRelay(reply(201, { mailbox: id, token: id }) as any).createMailbox("https://r.test")).toEqual({ relay: "https://r.test", mailbox: id, token: id });
    const f = reply(204), r = new ry.HttpRelay(f as any);
    await r.send(box, new Uint8Array(3));
    await r.ack(box, "1/2");
    await r.setPush(box, { platform: "fcm", token: "p" });
    await r.setPush(box, null);
    await r.deleteMailbox(box);
    expect(f.mock.calls.map(([u, i]) => `${i!.method} ${u}`)).toEqual([
      "POST https://r.test/v1/mailboxes/m/messages", "DELETE https://r.test/v1/mailboxes/m/messages/1%2F2",
      "PUT https://r.test/v1/mailboxes/m/push", "DELETE https://r.test/v1/mailboxes/m/push", "DELETE https://r.test/v1/mailboxes/m"]);
    const got = await new ry.HttpRelay(reply(200, { messages: [{ id: "1", blob: "AAAA" }, { id: "2", blob: "!" }] }) as any).fetch(box);
    expect(got.map((m) => m.blob.length)).toEqual([3, 0]);
  });
  it("maps errors", async () => {
    await expect(new ry.HttpRelay(reply(429) as any).ack(box, "1")).rejects.toMatchObject({ code: "rate_limited" });
    await expect(new ry.HttpRelay(reply(500) as any).ack(box, "1")).rejects.toMatchObject({ code: "relay" });
    await expect(new ry.HttpRelay((async () => { throw new Error("x"); }) as any).ack(box, "1")).rejects.toMatchObject({ code: "relay" });
  });
});
