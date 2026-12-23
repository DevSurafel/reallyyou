import { b64u, Device, type RelayTransport, randomBytes, SoftwareSigner } from "@reallyyou/core";

/** In-memory relay shared by the app under test and a scripted other phone. */
export function fakeRelay(): RelayTransport & { boxes: Map<string, { id: string; blob: Uint8Array }[]>; down: boolean } {
  let n = 0;
  const boxes = new Map<string, { id: string; blob: Uint8Array }[]>();
  const relay = {
    boxes, down: false,
    createMailbox: async (r: string) => {
      const mailbox = b64u(randomBytes(32));
      boxes.set(mailbox, []);
      return { relay: r, mailbox, token: "t" };
    },
    send: async (to: { mailbox: string }, blob: Uint8Array) => {
      if (relay.down) throw new (jest.requireActual("@reallyyou/core").ReallyYouError)("relay", "down");
      boxes.get(to.mailbox)!.push({ id: String(++n), blob });
    },
    fetch: async (b: { mailbox: string }) => [...boxes.get(b.mailbox)!],
    ack: async (b: { mailbox: string }, id: string) => void boxes.set(b.mailbox, boxes.get(b.mailbox)!.filter((m) => m.id !== id)),
    setPush: async () => undefined,
    deleteMailbox: async () => undefined,
  };
  return relay;
}
export const otherPhone = (relay: RelayTransport) => Device.open({ signer: SoftwareSigner.generate(), relay, relayUrl: "https://relay.test" });
