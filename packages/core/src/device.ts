import {
  type BoxKeyPair, type IdentityKey, type Signer, fingerprint, ready, secretOpen, secretSeal,
} from "./crypto.js";
import { b64u, fromUtf8, unb64u, utf8 } from "./encoding.js";
import { type LinkMessage, openLinkMessage, openSealed, type SealedMessage, sealLinkMessage, sealMessage } from "./envelope.js";
import { fail, ReallyYouError } from "./errors.js";
import {
  acceptOffer, type AcceptState, type Address, completeAccept, confirmAccept, createOffer, offerFromUri, type OfferState, offerToUri,
  type PairMode, type PairResult,
} from "./pairing.js";
import { buildReceipt, type Receipt } from "./receipt.js";
import { HttpRelay, type MailboxCredentials, type PushPlatform, type RelayTransport } from "./relay-client.js";
import { buildRequest, checkFresh, type CheckRequest, requestHash, type RequestDraft, signAnswer, verifyAnswer } from "./request.js";
import { checkWords, newRecoveryPhrase, recoveryKey, WORD_STEP, wordsAt } from "./words.js";

/** Holds the whole device state as one string. The app encrypts it at rest. */
export interface Store { load(): Promise<string | null>; save(state: string): Promise<void> }
export class MemoryStore implements Store {
  constructor(private value: string | null = null) {}
  async load(): Promise<string | null> { return this.value; }
  async save(s: string): Promise<void> { this.value = s; }
}

export type LinkStatus = "confirm_code" | "verified" | "key_changed";
export interface Link {
  id: string; name: string; status: LinkStatus; trust: PairMode; safetyCode: string; peerKey: IdentityKey | null; createdAt: number;
  /** True when this pairing would replace a contact whose device key was different. */
  replacesKey: boolean;
}
interface StoredLink extends Link {
  secret: string; peerFp: string; peerEk: string; ek: BoxKeyPair; peerAddress: Address; replaces: string[]; recent: number[];
}
export type CheckStatus = "waiting" | "confirmed" | "denied" | "no_answer" | "send_failed";
export interface OutgoingCheck { hash: string; linkId: string; request: CheckRequest; status: CheckStatus; answeredAt?: number }
export interface IncomingCheck { hash: string; linkId: string; request: CheckRequest; status: "waiting" | "yes" | "no" | "expired"; receivedAt: number }

export type DeviceEvent =
  | { type: "link_added"; linkId: string } | { type: "key_changed"; linkId: string } | { type: "incoming"; hash: string }
  | { type: "result"; hash: string; status: CheckStatus } | { type: "too_many_requests"; linkId: string }
  | { type: "impersonation_report"; linkId: string } | { type: "changed" };

interface State {
  v: 1; box: MailboxCredentials | null;
  /** Fingerprint of the identity key this state belongs to. */
  me?: string;
  offers: { state: OfferState; name: string; replaces: string[] }[];
  accepts: { state: AcceptState; name: string; replaces: string[] }[];
  links: StoredLink[]; outgoing: OutgoingCheck[]; incoming: IncomingCheck[];
  seen: Record<string, number>; receipts: Receipt[];
}
const EMPTY: State = { v: 1, box: null, offers: [], accepts: [], links: [], outgoing: [], incoming: [], seen: {}, receipts: [] };

export interface DeviceOptions {
  signer: Signer; store?: Store; relayUrl: string; relay?: RelayTransport;
  /** Unix time in whole seconds. */
  now?: () => number;
}

/** Push-fatigue limits, applied by the phone being asked, per contact. */
export const MAX_REQUESTS = 5;
export const REQUEST_WINDOW = 600;
const HISTORY = 200;

/** One ReallyYou device: pairing, checks, words, receipts and storage. */
export class Device {
  readonly fingerprint: string;
  private listeners = new Set<(e: DeviceEvent) => void>();
  private saving: Promise<void> = Promise.resolve();
  private processing: Promise<unknown> = Promise.resolve();
  private closed = false;

  private constructor(
    private readonly signer: Signer, private readonly store: Store, private readonly relay: RelayTransport,
    private readonly now: () => number, private relayUrl: string, private state: State,
  ) {
    this.fingerprint = fingerprint(signer.publicKey);
  }

  static async open(o: DeviceOptions): Promise<Device> {
    await ready();
    const store = o.store ?? new MemoryStore();
    const saved = await store.load();
    const state = saved ? (JSON.parse(saved) as State) : structuredCopy(EMPTY);
    const d = new Device(o.signer, store, o.relay ?? new HttpRelay(), o.now ?? (() => Math.floor(Date.now() / 1000)), o.relayUrl, state);
    if (state.me && state.me !== d.fingerprint) await d.becomeNewDevice();
    state.me = d.fingerprint;
    return d;
  }
  /** The identity key was lost, for example because the screen lock was removed. No old link may be used again. */
  private async becomeNewDevice(): Promise<void> {
    const old = this.state.links;
    Object.assign(this.state, { offers: [], accepts: [], incoming: [], me: this.fingerprint, links: old.map((l) => ({ ...l, status: "key_changed" as const })) });
    await this.save();
    await this.announceNewKey(old);
  }
  private async announceNewKey(links: Pick<StoredLink, "id" | "peerEk" | "peerAddress">[]): Promise<void> {
    for (const l of links) {
      const note = sealMessage(l.peerEk, { t: "key_change", link_id: l.id, new_ik: this.signer.publicKey });
      await this.relay.send(l.peerAddress, note).catch(() => undefined);
    }
  }

  subscribe(fn: (e: DeviceEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  /** Stops this object for good and asks the relay to delete its mailbox with everything in it. For erasing a device. */
  async retire(): Promise<void> {
    await this.close();
    if (this.state.box) await this.relay.deleteMailbox(this.state.box).catch(() => undefined); // an unused mailbox expires by itself
  }
  /** Stops this object for good: a request still in flight can no longer write to the store. Resolves when the last save is done. */
  async close(): Promise<void> {
    this.closed = true;
    this.listeners.clear();
    await this.saving.catch(() => undefined);
  }
  private emit(e: DeviceEvent): void {
    for (const l of this.listeners) l(e);
  }
  private save(): Promise<void> {
    if (this.closed) return Promise.reject(new ReallyYouError("not_found", "this device is closed"));
    const s = JSON.stringify(this.state);
    this.saving = this.saving.catch(() => undefined).then(() => this.store.save(s));
    return this.saving;
  }

  // ---- views ----
  get links(): Link[] {
    return this.state.links.map(({ id, name, status, trust, safetyCode, peerKey, createdAt, replacesKey }) =>
      ({ id, name, status, trust, safetyCode, peerKey, createdAt, replacesKey }));
  }
  get checks(): OutgoingCheck[] {
    return this.state.outgoing.map((c) => ({ ...c, status: c.status === "waiting" && this.now() >= c.request.expires_at ? "no_answer" : c.status }));
  }
  get incoming(): IncomingCheck[] {
    return this.state.incoming.map((c) => ({ ...c, status: c.status === "waiting" && this.now() >= c.request.expires_at ? "expired" : c.status }));
  }
  get receipts(): Receipt[] { return [...this.state.receipts]; }
  get relayAddress(): string { return this.state.box?.relay ?? this.relayUrl; }

  // ---- relay ----
  private async mailbox(): Promise<MailboxCredentials> {
    if (!this.state.box) {
      this.state.box = await this.relay.createMailbox(this.relayUrl);
      await this.save();
    }
    return this.state.box;
  }
  async setPush(push: { platform: PushPlatform; token: string } | null): Promise<void> {
    await this.relay.setPush(await this.mailbox(), push);
  }
  /** Changes the relay for a device with no contacts yet. Existing contacts know only the old address. */
  async useRelay(url: string): Promise<void> {
    if (this.state.links.length > 0) fail("relay", "remove contacts before changing the relay");
    if (this.state.box) await this.relay.deleteMailbox(this.state.box).catch(() => undefined);
    this.relayUrl = url;
    this.state.box = null;
    this.state.offers = [];
    this.state.accepts = [];
    await this.save();
  }

  // ---- pairing ----
  /** Shows a QR code (in person) or makes an invite link (remote). */
  async createOffer(mode: PairMode, name: string, replaces?: string): Promise<string> {
    const box = await this.mailbox();
    const s = createOffer(mode, this.signer.publicKey, { relay: box.relay, mailbox: box.mailbox }, this.now());
    this.state.offers = this.state.offers.filter((o) => o.state.offer.expires_at > this.now());
    this.state.offers.push({ state: s, name: cleanName(name), replaces: replaces ? [replaces] : [] });
    await this.save();
    return offerToUri(s.offer);
  }
  async acceptOffer(uri: string, name: string, replaces?: string): Promise<void> {
    const offer = offerFromUri(uri, this.now());
    const box = await this.mailbox();
    const { state, message } = await acceptOffer(offer, this.signer, { relay: box.relay, mailbox: box.mailbox }, this.now());
    this.state.accepts = this.state.accepts.filter((a) => a.state.offer.expires_at > this.now());
    this.state.accepts.push({ state, name: cleanName(name), replaces: replaces ? [replaces] : [] });
    await this.save();
    await this.relay.send(offer, sealMessage(offer.ek, { t: "pair_accept", ...message }));
  }
  private addLink(r: PairResult, ek: BoxKeyPair, name: string, replaces: string[]): void {
    const peerFp = fingerprint(r.peerKey);
    const same = this.state.links.filter((l) => replaces.includes(l.id) || l.peerFp === peerFp || l.name.toLowerCase() === name.toLowerCase());
    this.state.links.push({
      id: r.linkId, name, status: "confirm_code", trust: r.mode, safetyCode: r.safetyCode, peerKey: r.peerKey, createdAt: this.now(),
      replacesKey: same.some((l) => l.peerFp !== peerFp), secret: r.secret, peerFp, peerEk: r.peerEk, ek, peerAddress: r.peerAddress,
      replaces: same.map((l) => l.id), recent: [],
    });
  }
  /** Both people compared the safety code. `false` deletes the link: someone may be in the middle. */
  async confirmSafetyCode(linkId: string, matches: boolean): Promise<void> {
    const l = this.link(linkId);
    if (l.status !== "confirm_code") fail("wrong_link", "nothing to confirm");
    if (matches) {
      l.status = "verified";
      l.replacesKey = false;
      this.state.links = this.state.links.filter((x) => x === l || !l.replaces.includes(x.id));
      l.replaces = [];
    } else {
      this.state.links = this.state.links.filter((x) => x !== l);
    }
    await this.save();
    this.emit({ type: "changed" });
  }
  async removeLink(linkId: string): Promise<void> {
    this.state.links = this.state.links.filter((l) => l.id !== linkId);
    await this.save();
    this.emit({ type: "changed" });
  }
  async renameLink(linkId: string, name: string): Promise<void> {
    this.link(linkId).name = cleanName(name);
    await this.save();
    this.emit({ type: "changed" });
  }
  private link(id: string): StoredLink {
    return this.state.links.find((l) => l.id === id) ?? fail("not_found", "no such contact");
  }
  private verified(id: string): StoredLink {
    const l = this.link(id);
    if (l.status !== "verified") fail("link_not_verified", "this contact is not verified");
    return l;
  }

  // ---- checks ----
  async check(linkId: string, draft: RequestDraft): Promise<OutgoingCheck> {
    const l = this.verified(linkId);
    const request = buildRequest(draft, this.fingerprint, l.peerFp, this.now());
    const c: OutgoingCheck = { hash: requestHash(request), linkId, request, status: "waiting" };
    this.state.outgoing = [c, ...this.state.outgoing].slice(0, HISTORY);
    await this.save();
    try {
      await this.sendTo(l, { t: "check_request", request });
    } catch (e) {
      c.status = "send_failed";
      await this.save();
      throw e;
    }
    this.emit({ type: "changed" });
    return { ...c };
  }
  /** The signer asks for a fingerprint, face or PIN before anything is sent. */
  async answer(hash: string, answer: "yes" | "no"): Promise<void> {
    const c = this.state.incoming.find((x) => x.hash === hash) ?? fail("not_found", "no such request");
    if (c.status !== "waiting") fail("replayed", "already answered");
    const l = this.verified(c.linkId);
    const signed = await signAnswer(c.request, answer, this.signer, this.now());
    if (c.status !== "waiting") fail("replayed", "already answered");
    await this.sendTo(l, { t: "check_answer", ...signed });
    c.status = answer;
    await this.save();
    this.emit({ type: "changed" });
  }
  /** "Someone keeps trying to verify as me." Tells the asker, without a yes or no. */
  async reportImpersonation(hash: string): Promise<void> {
    const c = this.state.incoming.find((x) => x.hash === hash) ?? fail("not_found", "no such request");
    await this.sendTo(this.verified(c.linkId), { t: "impersonation_report", request_hash: hash, at: this.now() });
  }
  private sendTo(l: StoredLink, m: LinkMessage): Promise<void> {
    return this.relay.send(l.peerAddress, sealLinkMessage(l.secret, l.id, this.fingerprint, m));
  }

  // ---- offline words ----
  /** Words this device's owner reads out so that the contact can check them. */
  myWords(linkId: string): { words: string[]; secondsLeft: number } {
    const l = this.verified(linkId), now = this.now();
    return { words: wordsAt(l.secret, this.fingerprint, now), secondsLeft: WORD_STEP - (now % WORD_STEP) };
  }
  /** Checks words the contact read out. There is deliberately no call that reveals them first. */
  checkTheirWords(linkId: string, spoken: string): boolean {
    const l = this.verified(linkId);
    return checkWords(l.secret, l.peerFp, spoken, this.now());
  }

  // ---- receiving ----
  /** Fetches and handles waiting messages. Anything that does not verify is dropped. Returns how many were handled. */
  async poll(waitSeconds = 0): Promise<number> {
    if (this.closed) fail("not_found", "this device is closed");
    const box = await this.mailbox();
    const messages = await this.relay.fetch(box, waitSeconds);
    const run = this.processing.catch(() => undefined).then(async () => {
      let handled = 0;
      for (const m of messages) {
        if (this.closed) break; // not acknowledged, so nothing is lost
        const events: DeviceEvent[] = [];
        try {
          await this.handle(m.blob, events);
          handled++;
        } catch (e) {
          if (!(e instanceof ReallyYouError) || e.code === "relay" || e.code === "rate_limited") throw e;
        }
        this.prune();
        await this.save();
        await this.relay.ack(box, m.id);
        events.forEach((e) => this.emit(e));
      }
      return handled;
    });
    this.processing = run;
    return run;
  }

  private async handle(blob: Uint8Array, events: DeviceEvent[]): Promise<void> {
    for (const l of this.state.links) {
      if (!l.secret) continue;
      const m = attempt(() => openLinkMessage(l.secret, l.id, l.peerFp, blob));
      if (m) return this.handleLink(l, m, events);
    }
    for (const o of this.state.offers) {
      const m = attempt(() => openSealed(o.state.ek, blob));
      if (m) return this.handleAccept(o, m, events);
    }
    for (const a of this.state.accepts) {
      const m = attempt(() => openSealed(a.state.ek, blob));
      if (!m) continue;
      if (m.t !== "pair_confirm") return fail("bad_message", "unexpected message");
      const result = completeAccept(a.state, m);
      this.state.accepts = this.state.accepts.filter((x) => x !== a);
      this.addLink(result, a.state.ek, a.name, a.replaces);
      events.push({ type: "link_added", linkId: result.linkId });
      return;
    }
    for (const l of this.state.links) {
      const m = attempt(() => openSealed(l.ek, blob));
      if (!m) continue;
      if (m.t !== "key_change" || m.link_id !== l.id || fingerprint(m.new_ik) === l.peerFp) return fail("bad_message", "unexpected message");
      l.status = "key_changed";
      events.push({ type: "key_changed", linkId: l.id });
      return;
    }
    fail("decrypt_failed", "message is not for this device");
  }

  private async handleAccept(o: State["offers"][number], m: SealedMessage, events: DeviceEvent[]): Promise<void> {
    if (m.t !== "pair_accept") return fail("bad_message", "unexpected message");
    let done: Awaited<ReturnType<typeof confirmAccept>>;
    try {
      done = await confirmAccept(o.state, m, this.signer, this.now());
    } catch (e) {
      if (e instanceof ReallyYouError) throw e;
      this.state.offers = this.state.offers.filter((x) => x !== o);
      return fail("bad_signature", "pairing was cancelled on this device");
    }
    this.state.offers = this.state.offers.filter((x) => x !== o);
    this.addLink(done.result, o.state.ek, o.name, o.replaces);
    events.push({ type: "link_added", linkId: done.result.linkId });
    await this.save();
    try {
      await this.relay.send(m.body, sealMessage(m.body.ek, { t: "pair_confirm", ...done.message }));
    } catch (e) {
      // Undo, so that the unacknowledged reply is handled again on the next poll.
      this.state.links = this.state.links.filter((l) => l.id !== done.result.linkId);
      this.state.offers.push(o);
      await this.save();
      throw e;
    }
  }

  private handleLink(l: StoredLink, m: LinkMessage, events: DeviceEvent[]): void {
    const now = this.now();
    if (l.status !== "verified") fail("link_not_verified", "contact is not verified");
    if (m.t === "impersonation_report") {
      if (!this.state.outgoing.some((c) => c.hash === m.request_hash && c.linkId === l.id)) fail("wrong_request", "unknown request");
      events.push({ type: "impersonation_report", linkId: l.id });
      return;
    }
    if (m.t === "check_request") {
      const r = m.request, hash = requestHash(r);
      if (r.asker !== l.peerFp || r.asked !== this.fingerprint) fail("wrong_link", "request is for another link");
      checkFresh(r, now);
      if (Object.hasOwn(this.state.seen, hash)) fail("replayed", "request was already received");
      this.state.seen[hash] = r.expires_at;
      l.recent = l.recent.filter((t) => t > now - REQUEST_WINDOW);
      if (l.recent.length >= MAX_REQUESTS) {
        events.push({ type: "too_many_requests", linkId: l.id });
        return;
      }
      l.recent.push(now);
      this.state.incoming = [{ hash, linkId: l.id, request: r, status: "waiting" as const, receivedAt: now }, ...this.state.incoming].slice(0, HISTORY);
      events.push({ type: "incoming", hash });
      return;
    }
    const c = this.state.outgoing.find((x) => x.hash === m.answer.request_hash && x.linkId === l.id);
    if (!c) return fail("wrong_request", "answer to an unknown request");
    if (c.status !== "waiting") fail("replayed", "already answered");
    if (now >= c.request.expires_at) fail("expired", "answer came too late");
    const verdict = verifyAnswer(c.request, m, l.peerKey ?? fail("bad_key", "no key for this contact"));
    c.status = verdict === "yes" ? "confirmed" : "denied";
    c.answeredAt = now;
    this.state.receipts.unshift(buildReceipt(c.request, m, l.peerKey!, now));
    events.push({ type: "result", hash: c.hash, status: c.status });
  }

  private prune(): void {
    const now = this.now();
    for (const [h, exp] of Object.entries(this.state.seen)) if (exp < now) delete this.state.seen[h];
    this.state.offers = this.state.offers.filter((o) => o.state.offer.expires_at > now);
  }

  // ---- backup ----
  /**
   * Encrypted copy of contact names and receipts, plus the twelve words that open it.
   * Never contains the device key or link secrets.
   */
  exportBackup(): { file: string; phrase: string } {
    const phrase = newRecoveryPhrase();
    const body: Backup = {
      v: 1, old_fingerprint: this.fingerprint, receipts: this.state.receipts,
      links: this.state.links.map((l) => ({ id: l.id, name: l.name, trust: l.trust, peerEk: l.peerEk, peerFp: l.peerFp, peerAddress: l.peerAddress, createdAt: l.createdAt })),
    };
    const box = secretSeal(recoveryKey(phrase), BACKUP_AAD, utf8(JSON.stringify(body)));
    return { phrase, file: JSON.stringify({ format: "reallyyou-backup", v: 1, box: b64u(box) }) };
  }
  /** Restores onto a new device. Contacts come back unverified and are told that this device has a new key. */
  async restoreBackup(file: string, phrase: string): Promise<number> {
    if (this.state.links.length > 0) fail("bad_message", "restore only works on a fresh install");
    let body: Backup;
    try {
      const f = JSON.parse(file) as { format: string; v: number; box: string };
      if (f.format !== "reallyyou-backup" || f.v !== 1) return fail("bad_version", "unknown backup format");
      body = JSON.parse(fromUtf8(secretOpen(recoveryKey(phrase), BACKUP_AAD, unb64u(f.box)))) as Backup;
    } catch (e) {
      if (e instanceof ReallyYouError) throw e;
      return fail("bad_message", "not a ReallyYou backup");
    }
    this.state.receipts = body.receipts;
    this.state.links = body.links.map((l) => ({
      ...l, status: "key_changed" as const, safetyCode: "", peerKey: null, replacesKey: false, secret: "", ek: { pk: "", sk: "" }, replaces: [], recent: [],
    }));
    await this.save();
    await this.announceNewKey(body.links);
    this.emit({ type: "changed" });
    return body.links.length;
  }
}

const BACKUP_AAD = "reallyyou/v1/backup";
interface Backup {
  v: 1; old_fingerprint: string; receipts: Receipt[];
  links: Pick<StoredLink, "id" | "name" | "trust" | "peerEk" | "peerFp" | "peerAddress" | "createdAt">[];
}

/** undefined when the blob was encrypted for some other key; other errors pass through. */
function attempt<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ReallyYouError && (e.code === "decrypt_failed" || e.code === "bad_encoding")) return undefined;
    throw e;
  }
}
function cleanName(name: string): string {
  const n = name.replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "").trim();
  if (!n || n.length > 60) fail("bad_field", "enter a name");
  return n;
}
const structuredCopy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
