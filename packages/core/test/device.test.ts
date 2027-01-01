import { beforeEach, describe, expect, it } from "vitest";
import { Device, MAX_REQUESTS, sealLinkMessage, signAnswer, SoftwareSigner, newRecoveryPhrase, verifyReceipt, wordsAt, buildRequest, type Signer } from "../src/index.js";
import { Clock, FakeRelay, makeDevice, pair, RENT } from "./helpers.js";

let relay: FakeRelay, clock: Clock, A: Awaited<ReturnType<typeof makeDevice>>, B: typeof A;
beforeEach(async () => {
  relay = new FakeRelay();
  clock = new Clock();
  A = await makeDevice(relay, clock);
  B = await makeDevice(relay, clock, "ed25519");
});
const secretOf = (d: Device, id: string): string => (d as any).state.links.find((l: any) => l.id === id).secret;

describe("pairing", () => {
  it("gives both sides the same link and safety code", async () => {
    const { la, lb } = await pair(A.device, B.device);
    expect(la.id).toBe(lb.id);
    expect(la.safetyCode).toBe(lb.safetyCode);
    expect(la.safetyCode).toMatch(/^\d{3} \d{3} \d{3}$/);
    expect(A.device.links[0]).toMatchObject({ name: "Bob", status: "verified", trust: "in_person" });
  });
  it("labels remote pairing as remote", async () => {
    await pair(A.device, B.device, "remote");
    expect(A.device.links[0]!.trust).toBe("remote");
  });
  it("blocks checks until the code is confirmed, and deletes the link on mismatch", async () => {
    const { la } = await pair(A.device, B.device, "remote", ["Bob", "Alice"], false);
    await expect(A.device.check(la.id, RENT)).rejects.toMatchObject({ code: "link_not_verified" });
    await A.device.confirmSafetyCode(la.id, false);
    expect(A.device.links).toHaveLength(0);
  });
  it("shows different codes when someone sits in the middle", async () => {
    const M1 = await makeDevice(relay, clock), M2 = await makeDevice(relay, clock);
    const { la } = await pair(A.device, M1.device, "remote", ["Bob", "Alice"], false);
    const { lb } = await pair(M2.device, B.device, "remote", ["Bob", "Alice"], false);
    expect(la.safetyCode).not.toBe(lb.safetyCode);
  });
  it("uses each offer once and rejects expired ones", async () => {
    const uri = await A.device.createOffer("in_person", "Bob");
    await B.device.acceptOffer(uri, "Alice");
    const C = await makeDevice(relay, clock);
    await C.device.acceptOffer(uri, "Alice");
    await A.device.poll();
    expect(A.device.links).toHaveLength(1);
    clock.t += 700;
    await expect(C.device.acceptOffer(uri, "Alice")).rejects.toMatchObject({ code: "expired" });
  });
  it("retries the confirmation if the relay fails", async () => {
    await B.device.acceptOffer(await A.device.createOffer("in_person", "Bob"), "Alice");
    relay.failSend = true;
    await expect(A.device.poll()).rejects.toMatchObject({ code: "relay" });
    expect(A.device.links).toHaveLength(0);
    relay.failSend = false;
    await A.device.poll();
    await B.device.poll();
    expect(B.device.links).toHaveLength(1);
  });
  it("flags a contact who comes back with a different key and replaces them only once verified", async () => {
    await pair(A.device, B.device);
    const B2 = await makeDevice(relay, clock);
    const { la } = await pair(A.device, B2.device, "in_person", ["bob", "Alice"], false);
    expect(la.replacesKey).toBe(true);
    expect(A.device.links).toHaveLength(2);
    await A.device.confirmSafetyCode(la.id, true);
    expect(A.device.links).toMatchObject([{ id: la.id, status: "verified" }]);
  });
  it("does not pair with itself", async () => {
    await expect(A.device.acceptOffer(await A.device.createOffer("in_person", "Me"), "Me")).rejects.toMatchObject({ code: "bad_key" });
  });
  it("drops the offer when the owner cancels the signature prompt", async () => {
    const cancel: Signer = { publicKey: A.signer.publicKey, sign: () => Promise.reject(new Error("cancelled")) };
    const C = await Device.open({ signer: cancel, relay, relayUrl: "https://relay.test", now: clock.now });
    await B.device.acceptOffer(await C.createOffer("in_person", "Bob"), "C");
    expect(await C.poll()).toBe(0);
    expect(C.links).toHaveLength(0);
  });
});

describe("checks", () => {
  let id: string;
  beforeEach(async () => { id = (await pair(A.device, B.device)).la.id; });
  const run = async (ans: "yes" | "no") => {
    const c = await A.device.check(id, RENT);
    await B.device.poll();
    await B.device.answer(c.hash, ans);
    await A.device.poll();
    return c;
  };

  it("confirms the exact request and stores a valid receipt", async () => {
    const c = await run("yes");
    expect(B.device.incoming[0]!.request.fields).toEqual(RENT.fields);
    expect(A.device.checks[0]!.status).toBe("confirmed");
    expect(A.events).toContainEqual({ type: "result", hash: c.hash, status: "confirmed" });
    expect(verifyReceipt(JSON.parse(JSON.stringify(A.device.receipts[0]))).answer).toBe("yes");
  });
  it("reports a denial", async () => {
    await run("no");
    expect(A.device.checks[0]!.status).toBe("denied");
  });
  it("treats silence as no answer, never as yes", async () => {
    await A.device.check(id, RENT);
    expect(A.device.checks[0]!.status).toBe("waiting");
    clock.t += 600;
    expect(A.device.checks[0]!.status).toBe("no_answer");
    await B.device.poll();
    expect(B.device.incoming).toHaveLength(0);
  });
  it("ignores an answer that arrives after expiry", async () => {
    const c = await A.device.check(id, RENT);
    await B.device.poll();
    await B.device.answer(c.hash, "yes");
    clock.t += 600;
    await A.device.poll();
    expect(A.device.checks[0]!.status).toBe("no_answer");
    expect(A.device.receipts).toHaveLength(0);
  });
  it("refuses to answer an expired request", async () => {
    const c = await A.device.check(id, RENT);
    await B.device.poll();
    clock.t += 600;
    expect(B.device.incoming[0]!.status).toBe("expired");
    await expect(B.device.answer(c.hash, "yes")).rejects.toMatchObject({ code: "expired" });
  });
  it("does not let an old yes confirm a new identical request", async () => {
    await run("yes");
    const old = relay.log.at(-1)!;
    await A.device.check(id, RENT);
    relay.inject(old.mailbox, old.blob);
    await A.device.poll();
    expect(A.device.checks[0]!.status).toBe("waiting");
  });
  it("shows a replayed request only once", async () => {
    await A.device.check(id, RENT);
    const m = relay.log.at(-1)!;
    relay.inject(m.mailbox, m.blob);
    await B.device.poll();
    expect(B.device.incoming).toHaveLength(1);
  });
  it("fails closed when the relay changes any byte", async () => {
    for (const pos of [0, 30, 1000, 2087]) {
      relay.tamper = (b) => { const x = b.slice(); x[pos]! ^= 1; return x; };
      await A.device.check(id, RENT);
      await B.device.poll();
      expect(B.device.incoming).toHaveLength(0);
    }
    relay.tamper = (b) => b.subarray(0, 100);
    await A.device.check(id, RENT);
    await B.device.poll();
    expect(B.device.incoming).toHaveLength(0);
  });
  it("rejects a yes signed by another key, even with the link secret stolen", async () => {
    const c = await A.device.check(id, RENT);
    const thief = SoftwareSigner.generate();
    const answer = { v: 1, t: "answer", request_hash: c.hash, answer: "yes", asker: c.request.asker, asked: c.request.asked, answered_at: clock.t } as const;
    const sig = await thief.sign("reallyyou/v1/answer\n" + JSON.stringify(answer));
    const blob = sealLinkMessage(secretOf(A.device, id), id, B.device.fingerprint, { t: "check_answer", answer, sig });
    relay.inject((A.device as any).state.box.mailbox, blob);
    await A.device.poll();
    expect(A.device.checks[0]!.status).toBe("waiting");
  });
  it("rejects a no whose answer field was flipped to yes", async () => {
    const c = await A.device.check(id, RENT);
    const s = await signAnswer(c.request, "no", B.signer, clock.t);
    const blob = sealLinkMessage(secretOf(A.device, id), id, B.device.fingerprint, { t: "check_answer", answer: { ...s.answer, answer: "yes" }, sig: s.sig });
    relay.inject((A.device as any).state.box.mailbox, blob);
    await A.device.poll();
    expect(A.device.checks[0]!.status).toBe("waiting");
  });
  it("does not accept its own reflected message", async () => {
    await A.device.check(id, RENT);
    relay.inject((A.device as any).state.box.mailbox, relay.log.at(-1)!.blob);
    await A.device.poll();
    expect(A.device.incoming).toHaveLength(0);
  });
  it("rejects a request naming other devices", async () => {
    const r = buildRequest(RENT, "A".repeat(43), B.device.fingerprint, clock.t);
    relay.inject((B.device as any).state.box.mailbox, sealLinkMessage(secretOf(A.device, id), id, A.device.fingerprint, { t: "check_request", request: r }));
    await B.device.poll();
    expect(B.device.incoming).toHaveLength(0);
  });
  it("limits repeated requests", async () => {
    for (let i = 0; i < MAX_REQUESTS + 2; i++) await A.device.check(id, RENT);
    await B.device.poll();
    expect(B.device.incoming).toHaveLength(MAX_REQUESTS);
    expect(B.events.filter((e) => e.type === "too_many_requests")).toHaveLength(2);
  });
  it("answers once", async () => {
    const c = await run("no");
    await expect(B.device.answer(c.hash, "yes")).rejects.toMatchObject({ code: "replayed" });
    await expect(B.device.answer("nope", "yes")).rejects.toMatchObject({ code: "not_found" });
  });
  it("tells the asker about impersonation", async () => {
    const c = await A.device.check(id, RENT);
    await B.device.poll();
    await B.device.reportImpersonation(c.hash);
    await A.device.poll();
    expect(A.events).toContainEqual({ type: "impersonation_report", linkId: id });
    expect(A.device.checks[0]!.status).toBe("waiting");
  });
  it("marks a check that could not be sent", async () => {
    relay.failSend = true;
    await expect(A.device.check(id, RENT)).rejects.toMatchObject({ code: "relay" });
    expect(A.device.checks[0]!.status).toBe("send_failed");
  });
  it("survives a restart", async () => {
    const c = await A.device.check(id, RENT);
    const again = await Device.open({ signer: A.signer, store: A.store, relay, relayUrl: "https://relay.test", now: clock.now });
    await B.device.poll();
    await B.device.answer(c.hash, "yes");
    await again.poll();
    expect(again.checks[0]!.status).toBe("confirmed");
  });
});

describe("words", () => {
  it("match across devices, differ by direction and expire", async () => {
    const { la } = await pair(A.device, B.device);
    const bob = B.device.myWords(la.id);
    expect(bob.words).toHaveLength(3);
    expect(A.device.checkTheirWords(la.id, bob.words.join("  ").toUpperCase())).toBe(true);
    expect(A.device.checkTheirWords(la.id, A.device.myWords(la.id).words.join(" "))).toBe(false);
    clock.t += 180;
    expect(A.device.checkTheirWords(la.id, bob.words.join(" "))).toBe(false);
    expect(wordsAt(secretOf(A.device, la.id), B.device.fingerprint, clock.t - 180)).toEqual(bob.words);
  });
});

describe("new phone", () => {
  it("restores contacts as unverified, warns them, and fails closed until re-paired", async () => {
    const { la } = await pair(A.device, B.device);
    const c = await A.device.check(la.id, RENT);
    await B.device.poll();
    await B.device.answer(c.hash, "yes");
    await A.device.poll();
    const { file, phrase } = A.device.exportBackup();
    expect(file).not.toMatch(/Bob\\?"/); // with the quote: random base64 can spell "Bob"
    const N = await makeDevice(relay, clock);
    await expect(N.device.restoreBackup(file, newRecoveryPhrase())).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(N.device.restoreBackup("{}", "x")).rejects.toMatchObject({ code: "bad_version" });
    await expect(N.device.restoreBackup("nonsense", "x")).rejects.toMatchObject({ code: "bad_message" });
    expect(await N.device.restoreBackup(file, ` ${phrase.toUpperCase()} `)).toBe(1);
    expect(N.device.links).toMatchObject([{ name: "Bob", status: "key_changed" }]);
    expect(N.device.receipts).toHaveLength(1);
    await expect(N.device.check(la.id, RENT)).rejects.toMatchObject({ code: "link_not_verified" });
    await B.device.poll();
    expect(B.device.links[0]!.status).toBe("key_changed");
    expect(B.events).toContainEqual({ type: "key_changed", linkId: la.id });
    await expect(B.device.check(la.id, RENT)).rejects.toMatchObject({ code: "link_not_verified" });
    await pair(N.device, B.device);
    expect(N.device.links).toMatchObject([{ name: "Bob", status: "verified" }]);
    expect(B.device.links).toMatchObject([{ name: "Alice", status: "verified" }]);
  });
  it("treats a lost identity key like a new phone", async () => {
    const { la } = await pair(A.device, B.device);
    const again = await Device.open({ signer: SoftwareSigner.generate(), store: A.store, relay, relayUrl: "https://relay.test", now: clock.now });
    expect(again.links).toMatchObject([{ name: "Bob", status: "key_changed" }]);
    await expect(again.check(la.id, RENT)).rejects.toMatchObject({ code: "link_not_verified" });
    await B.device.poll();
    expect(B.device.links[0]!.status).toBe("key_changed");
  });
  it("needs valid words and an empty device", async () => {
    await expect(A.device.restoreBackup(A.device.exportBackup().file, "one two")).rejects.toMatchObject({ code: "bad_field" });
    await pair(A.device, B.device);
    await expect(A.device.restoreBackup("{}", "x")).rejects.toMatchObject({ code: "bad_message" });
  });
});

describe("housekeeping", () => {
  it("deletes its mailbox when it is retired, and does not mind a relay that is down", async () => {
    await pair(A.device, B.device);
    const gone: unknown[] = [];
    relay.deleteMailbox = async (b) => { gone.push(b); };
    await A.device.retire();
    expect(gone).toHaveLength(1);
    relay.deleteMailbox = async () => { throw new Error("down"); };
    await B.device.retire();
    await expect(B.device.poll()).rejects.toMatchObject({ code: "not_found" });
  });
  it("writes nothing after it is closed, even with a request in flight", async () => {
    const { la } = await pair(A.device, B.device);
    await B.device.check(la.id, RENT);
    const fetch = relay.fetch.bind(relay);
    let release = (): void => undefined;
    relay.fetch = async (b) => { const r = await fetch(b); await new Promise<void>((done) => { release = done; }); return r; };
    const pending = A.device.poll();
    await new Promise((r) => setTimeout(r, 5));
    await A.device.close();
    await A.store.save("erased");
    release();
    expect(await pending).toBe(0);
    expect(await A.store.load()).toBe("erased");
    await expect(A.device.poll()).rejects.toMatchObject({ code: "not_found" });
    await expect(A.device.renameLink(la.id, "x")).rejects.toMatchObject({ code: "not_found" });
  });
  it("renames, removes, and changes relay only without contacts", async () => {
    await A.device.useRelay("https://other.test");
    const { la } = await pair(A.device, B.device);
    expect(A.device.relayAddress).toBe("https://other.test");
    await A.device.renameLink(la.id, " Robert\u202e ");
    expect(A.device.links[0]!.name).toBe("Robert");
    await expect(A.device.renameLink(la.id, "  ")).rejects.toMatchObject({ code: "bad_field" });
    await expect(A.device.useRelay("https://x.test")).rejects.toMatchObject({ code: "relay" });
    await A.device.setPush(null);
    await A.device.removeLink(la.id);
    expect(A.device.links).toHaveLength(0);
  });
});
