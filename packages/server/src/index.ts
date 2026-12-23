import { randomBytes as nodeRandom, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  b64u, Device, fingerprint, jcs, type Link, type OutgoingCheck, type Receipt, type RelayTransport, requestHash, type RequestFields, type RequestType, SoftwareSigner, type Store, unb64u,
} from "@reallyyou/core";

export type { Receipt, RequestFields, RequestType } from "@reallyyou/core";

/** One action, exactly as it will be carried out. */
export interface Action { type: RequestType; fields: RequestFields }
export type ContactStatus = "none" | "invited" | "compare_code" | "linked" | "key_changed";
export type VerificationStatus = "waiting" | "confirmed" | "denied" | "no_answer" | "send_failed";
export interface Verification { id: string; account: string; status: VerificationStatus; expiresAt: number }

interface Data { v: 1; contacts: Record<string, { label: string; peer?: string }>; checks: Record<string, { account: string; action: string; used: boolean }> }

export class FileStore implements Store {
  constructor(private readonly path: string) {}
  async load(): Promise<string | null> {
    return readFile(this.path, "utf8").catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : Promise.reject(e)));
  }
  async save(s: string): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(`${this.path}.tmp`, s, { mode: 0o600 });
    await rename(`${this.path}.tmp`, this.path);
  }
}

/** Loads the service's Ed25519 identity key, creating it on first use. Back it up like any other server key. */
export async function signerFromFile(path: string): Promise<SoftwareSigner> {
  let text = await new FileStore(path).load();
  if (!text) {
    text = b64u(new Uint8Array(nodeRandom(32)));
    await new FileStore(path).save(text);
    await chmod(path, 0o600);
  }
  return new SoftwareSigner("ed25519", unb64u(text.trim(), 32));
}

export interface VerifierOptions {
  /** Shown to the contact as "Asked by". */
  serviceName: string;
  relayUrl: string; signer: SoftwareSigner; store: Store; dataStore: Store;
  relay?: RelayTransport; now?: () => number;
}

/** The server side of "Verify with ReallyYou". Your server is a ReallyYou device, linked to one trusted contact per account. */
export class Verifier {
  private constructor(private readonly o: VerifierOptions, private readonly device: Device, private readonly data: Data) {}

  static async open(o: VerifierOptions): Promise<Verifier> {
    const device = await Device.open({ signer: o.signer, store: o.store, relayUrl: o.relayUrl, ...(o.relay ? { relay: o.relay } : {}), ...(o.now ? { now: o.now } : {}) });
    const saved = await o.dataStore.load();
    return new Verifier(o, device, saved ? (JSON.parse(saved) as Data) : { v: 1, contacts: {}, checks: {} });
  }
  private save = (): Promise<void> => this.o.dataStore.save(JSON.stringify(this.data));

  // ---- linking a trusted contact ----
  /** Returns an invite link for the contact's phone. Call only after the account owner has signed in again. */
  async invite(account: string): Promise<string> {
    const label = `acct-${b64u(new Uint8Array(nodeRandom(12)))}`; // the device's own name for this link; never leaves the server
    const uri = await this.device.createOffer("remote", label);
    const old = this.link(account);
    this.data.contacts[account] = { label };
    const shared = old && Object.keys(this.data.contacts).some((a) => this.link(a)?.id === old.id);
    if (old && !shared) await this.device.removeLink(old.id);
    await this.save();
    return uri;
  }
  /**
   * One person can be the contact for several accounts. Pairing the same phone again replaces its older link,
   * so an account whose own link is gone uses the newer verified link with the same device key.
   */
  private link(account: string): Link | undefined {
    const c = Object.hasOwn(this.data.contacts, account) ? this.data.contacts[account]! : undefined;
    if (!c) return undefined;
    return this.device.links.find((l) => l.name === c.label)
      ?? this.device.links.find((l) => c.peer && l.status === "verified" && l.peerKey && fingerprint(l.peerKey) === c.peer);
  }
  contactStatus(account: string): ContactStatus {
    if (!Object.hasOwn(this.data.contacts, account)) return "none";
    const l = this.link(account);
    return !l ? "invited" : l.status === "confirm_code" ? "compare_code" : l.status === "verified" ? "linked" : "key_changed";
  }
  /** `code` is what the account owner read from the contact's phone. A wrong code deletes the link. */
  async confirmContact(account: string, code: string): Promise<boolean> {
    const l = this.link(account);
    if (!l || l.status !== "confirm_code") return false;
    const a = Buffer.from(l.safetyCode.replace(/ /g, "")), b = Buffer.from(code.replace(/\D/g, ""));
    const same = a.length === b.length && timingSafeEqual(a, b);
    await this.device.confirmSafetyCode(l.id, same);
    if (same) this.data.contacts[account]!.peer = fingerprint(l.peerKey!);
    else delete this.data.contacts[account];
    await this.save();
    return same;
  }

  // ---- verifying an action ----
  async start(account: string, action: Action): Promise<Verification> {
    const l = this.link(account);
    if (!l) throw new Error("this account has no linked contact");
    const fields = { ...action.fields, requested_by: this.o.serviceName };
    const c = await this.device.check(l.id, { type: action.type, fields, channel: "web" });
    this.data.checks[c.hash] = { account, action: canonical(action), used: false };
    await this.save();
    return this.view(account, c);
  }
  private view = (account: string, c: OutgoingCheck): Verification => ({ id: c.hash, account, status: c.status, expiresAt: c.request.expires_at });

  get(account: string, id: string): Verification | null {
    const mine = Object.hasOwn(this.data.checks, id) && this.data.checks[id]!.account === account;
    const c = mine ? this.device.checks.find((x) => x.hash === id) : undefined;
    return c ? this.view(account, c) : null;
  }
  /**
   * Call this right before you carry out the action, with the action as it now stands. True only if the contact confirmed
   * exactly this action, in this verification, within `maxAgeSeconds`, and it was not used before.
   */
  async consume(account: string, id: string, action: Action, maxAgeSeconds = 600): Promise<boolean> {
    const v = this.get(account, id), record = this.data.checks[id];
    if (!v || v.status !== "confirmed" || !record || record.used || record.action !== canonical(action)) return false;
    const answeredAt = this.device.checks.find((x) => x.hash === id)!.answeredAt ?? 0;
    if ((this.o.now?.() ?? Math.floor(Date.now() / 1000)) - answeredAt > maxAgeSeconds) return false;
    record.used = true; // set before the first await, so two calls at once cannot both succeed
    await this.save();
    return true;
  }
  receipt(account: string, id: string): Receipt | null {
    return this.get(account, id) ? (this.device.receipts.find((r) => requestHash(r.request) === id) ?? null) : null;
  }

  /** Receives answers until the signal aborts. Run once per process, and use one process per identity key. */
  async listen(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await this.device.poll(10);
      } catch {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }
  poll = (): Promise<number> => this.device.poll();
}
const canonical = (a: Action): string => jcs({ type: a.type, fields: a.fields });
