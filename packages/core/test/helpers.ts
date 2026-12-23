import { Device, type DeviceEvent, MemoryStore, SoftwareSigner, b64u, randomBytes, type Address, type MailboxCredentials, type RelayMessage, type RelayTransport, ReallyYouError } from "../src/index.js";

/** In-memory relay. `tamper` lets a test play the malicious relay. */
export class FakeRelay implements RelayTransport {
  boxes = new Map<string, { token: string; queue: RelayMessage[] }>();
  log: { mailbox: string; blob: Uint8Array }[] = [];
  tamper: (blob: Uint8Array) => Uint8Array = (b) => b;
  failSend = false;
  private n = 0;
  async createMailbox(relay: string): Promise<MailboxCredentials> {
    const c = { relay, mailbox: b64u(randomBytes(32)), token: b64u(randomBytes(32)) };
    this.boxes.set(c.mailbox, { token: c.token, queue: [] });
    return c;
  }
  async send(to: Address, blob: Uint8Array): Promise<void> {
    if (this.failSend) throw new ReallyYouError("relay", "down");
    this.log.push({ mailbox: to.mailbox, blob });
    this.inject(to.mailbox, this.tamper(blob));
  }
  inject(mailbox: string, blob: Uint8Array): void {
    this.boxes.get(mailbox)!.queue.push({ id: String(++this.n), blob });
  }
  async fetch(b: MailboxCredentials): Promise<RelayMessage[]> { return [...this.boxes.get(b.mailbox)!.queue]; }
  async ack(b: MailboxCredentials, id: string): Promise<void> {
    const x = this.boxes.get(b.mailbox)!;
    x.queue = x.queue.filter((m) => m.id !== id);
  }
  async setPush(): Promise<void> {}
  async deleteMailbox(b: MailboxCredentials): Promise<void> { this.boxes.delete(b.mailbox); }
}

export class Clock { t = 1_766_480_000; now = (): number => this.t }

export async function makeDevice(relay: RelayTransport, clock: Clock, alg: "p256" | "ed25519" = "p256") {
  const store = new MemoryStore(), signer = SoftwareSigner.generate(alg);
  const device = await Device.open({ signer, store, relay, relayUrl: "https://relay.test", now: clock.now });
  const events: DeviceEvent[] = [];
  device.subscribe((e) => events.push(e));
  return { device, store, signer, events };
}

export async function pair(a: Device, b: Device, mode: "in_person" | "remote" = "in_person", names = ["Bob", "Alice"], confirm = true) {
  await b.acceptOffer(await a.createOffer(mode, names[0]!), names[1]!);
  await a.poll();
  await b.poll();
  const la = a.links.at(-1)!, lb = b.links.at(-1)!;
  if (confirm) {
    await a.confirmSafetyCode(la.id, true);
    await b.confirmSafetyCode(lb.id, true);
  }
  return { la, lb };
}
export const RENT = { type: "money_transfer" as const, channel: "phone_call" as const, fields: { amount: "25000", currency: "ETB", payee: "account ending 4471", reason: "rent" } };
