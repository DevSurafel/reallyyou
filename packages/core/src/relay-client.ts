import { b64u, unb64u } from "./encoding.js";
import { ReallyYouError } from "./errors.js";
import type { Address } from "./pairing.js";

export interface MailboxCredentials extends Address { token: string }
export interface RelayMessage { id: string; blob: Uint8Array }
export type PushPlatform = "apns" | "apns_sandbox" | "fcm";

export interface RelayTransport {
  createMailbox(relay: string): Promise<MailboxCredentials>;
  send(to: Address, blob: Uint8Array): Promise<void>;
  fetch(box: MailboxCredentials, waitSeconds?: number): Promise<RelayMessage[]>;
  ack(box: MailboxCredentials, id: string): Promise<void>;
  setPush(box: MailboxCredentials, push: { platform: PushPlatform; token: string } | null): Promise<void>;
  deleteMailbox(box: MailboxCredentials): Promise<void>;
}

export class HttpRelay implements RelayTransport {
  constructor(private readonly doFetch: typeof fetch = (...a) => fetch(...a), private readonly timeoutMs = 15_000) {}

  private async call(url: string, init: { method: string; token?: string; body?: unknown; extraMs?: number }): Promise<unknown> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs + (init.extraMs ?? 0));
    try {
      const res = await this.doFetch(url, {
        method: init.method, signal: ctl.signal,
        headers: {
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
          ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
      if (res.status === 429) throw new ReallyYouError("rate_limited", "the relay is rate limiting this device");
      if (!res.ok) throw new ReallyYouError("relay", `relay answered ${res.status}`);
      return res.status === 204 ? null : await res.json();
    } catch (e) {
      if (e instanceof ReallyYouError) throw e;
      throw new ReallyYouError("relay", "relay unreachable");
    } finally {
      clearTimeout(timer);
    }
  }
  private box = (b: Address) => `${b.relay.replace(/\/$/, "")}/v1/mailboxes/${b.mailbox}`;

  async createMailbox(relay: string): Promise<MailboxCredentials> {
    const r = (await this.call(`${relay.replace(/\/$/, "")}/v1/mailboxes`, { method: "POST" })) as { mailbox: string; token: string };
    unb64u(r.mailbox, 32);
    unb64u(r.token, 32);
    return { relay, mailbox: r.mailbox, token: r.token };
  }
  async send(to: Address, blob: Uint8Array): Promise<void> {
    await this.call(`${this.box(to)}/messages`, { method: "POST", body: { blob: b64u(blob) } });
  }
  async fetch(box: MailboxCredentials, waitSeconds = 0): Promise<RelayMessage[]> {
    const r = (await this.call(`${this.box(box)}/messages?wait=${waitSeconds}`, { method: "GET", token: box.token, extraMs: waitSeconds * 1000 })) as
      { messages: { id: string; blob: string }[] };
    return r.messages.map((m) => ({ id: String(m.id), blob: safeBlob(m.blob) }));
  }
  async ack(box: MailboxCredentials, id: string): Promise<void> {
    await this.call(`${this.box(box)}/messages/${encodeURIComponent(id)}`, { method: "DELETE", token: box.token });
  }
  async setPush(box: MailboxCredentials, push: { platform: PushPlatform; token: string } | null): Promise<void> {
    await this.call(`${this.box(box)}/push`, push ? { method: "PUT", token: box.token, body: push } : { method: "DELETE", token: box.token });
  }
  async deleteMailbox(box: MailboxCredentials): Promise<void> {
    await this.call(this.box(box), { method: "DELETE", token: box.token });
  }
}

/** A malformed blob becomes an empty one, which fails to decrypt and is then acknowledged and dropped. */
function safeBlob(s: unknown): Uint8Array {
  try {
    return unb64u(s as string);
  } catch {
    return new Uint8Array(0);
  }
}
