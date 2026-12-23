import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Device, MemoryStore, ready, SoftwareSigner, verifyReceipt } from "@reallyyou/core";
import { beforeEach, describe, expect, it } from "vitest";
import { type Action, FileStore, signerFromFile, Verifier } from "../src/index.js";
import { Clock, FakeRelay } from "../../core/test/helpers.js";

const PAY: Action = { type: "money_transfer", fields: { amount: "4200", currency: "ETB", payee: "Kebede, account ending 0912" } };
let v: Verifier, phone: Device, clock: Clock;
beforeEach(async () => {
  await ready();
  clock = new Clock();
  const relay = new FakeRelay() as any;
  v = await Verifier.open({ serviceName: "Demo Market", relayUrl: "https://r.test", signer: SoftwareSigner.generate("ed25519"), store: new MemoryStore(), dataStore: new MemoryStore(), relay, now: clock.now });
  phone = await Device.open({ signer: SoftwareSigner.generate(), relay, relayUrl: "https://r.test", now: clock.now });
});
async function link(account = "a1") {
  await phone.acceptOffer(await v.invite(account), "Demo Market");
  await v.poll();
  await phone.poll();
  const l = phone.links.at(-1)!;
  expect(v.contactStatus(account)).toBe("compare_code");
  await phone.confirmSafetyCode(l.id, true);
  expect(await v.confirmContact(account, l.safetyCode)).toBe(true);
}
async function answer(a: "yes" | "no") {
  await phone.poll();
  await phone.answer(phone.incoming[0]!.hash, a);
  await v.poll();
}

describe("Verifier", () => {
  it("links a contact only with the right code", async () => {
    expect(v.contactStatus("a1")).toBe("none");
    await phone.acceptOffer(await v.invite("a1"), "Demo Market");
    expect(v.contactStatus("a1")).toBe("invited");
    await v.poll();
    expect(await v.confirmContact("a1", "000 000 00")).toBe(false);
    expect(v.contactStatus("a1")).toBe("none");
    await expect(v.start("a1", PAY)).rejects.toThrow(/no linked contact/);
  });
  it("allows exactly the confirmed action, once", async () => {
    await link();
    const s = await v.start("a1", PAY);
    expect(await v.consume("a1", s.id, PAY)).toBe(false);
    await answer("yes");
    expect(phone.incoming[0]!.request.fields).toEqual({ ...PAY.fields, requested_by: "Demo Market" });
    expect(v.get("a1", s.id)!.status).toBe("confirmed");
    expect(await v.consume("a1", s.id, { ...PAY, fields: { ...PAY.fields, payee: "Someone else" } })).toBe(false);
    expect(await v.consume("a1", s.id, { ...PAY, fields: { ...PAY.fields, amount: "42000" } })).toBe(false);
    expect(await v.consume("a2", s.id, PAY)).toBe(false);
    expect((await Promise.all([v.consume("a1", s.id, PAY), v.consume("a1", s.id, PAY)])).filter(Boolean)).toHaveLength(1);
    expect(verifyReceipt(v.receipt("a1", s.id)).answer).toBe("yes");
    expect(v.receipt("a2", s.id)).toBeNull();
  });
  it("refuses denied, unanswered and stale verifications", async () => {
    await link();
    const no = await v.start("a1", PAY);
    await answer("no");
    expect(await v.consume("a1", no.id, PAY)).toBe(false);
    const old = await v.start("a1", PAY);
    await answer("yes");
    clock.t += 601;
    expect(await v.consume("a1", old.id, PAY)).toBe(false);
    const quiet = await v.start("a1", PAY);
    clock.t += 601;
    expect(v.get("a1", quiet.id)!.status).toBe("no_answer");
    expect(v.get("a1", "__proto__")).toBeNull();
    expect(v.contactStatus("constructor")).toBe("none");
  });
  it("keeps accounts apart and replaces an old contact", async () => {
    await link("a1");
    await link("a2");
    expect([v.contactStatus("a1"), v.contactStatus("a2")]).toEqual(["linked", "linked"]);
    await v.invite("a1");
    expect([v.contactStatus("a1"), v.contactStatus("a2")]).toEqual(["invited", "linked"]);
  });
  it("stores its key privately", async () => {
    const p = join(await mkdtemp(join(tmpdir(), "ry-")), "k", "id.key");
    expect((await signerFromFile(p)).publicKey).toEqual((await signerFromFile(p)).publicKey);
    expect((await stat(p)).mode & 0o777).toBe(0o600);
    expect(await new FileStore(p + "x").load()).toBeNull();
  });
});
