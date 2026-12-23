# @reallyyou/core

The [ReallyYou protocol](../../spec/reallyyou-protocol.md) for browsers, Node.js 20+ and React Native. Apache-2.0.

```ts
import { Device, SoftwareSigner } from "@reallyyou/core";

const me = await Device.open({ signer: SoftwareSigner.generate(), relayUrl: "https://relay.example" });
const uri = await me.createOffer("in_person", "Bob");        // show as a QR code
await me.poll();                                              // Bob's reply
await me.confirmSafetyCode(me.links[0]!.id, true);            // after both of you compared it
const c = await me.check(me.links[0]!.id, {
  type: "money_transfer", channel: "phone_call",
  fields: { amount: "25000", currency: "ETB", payee: "account ending 4471" },
});
await me.poll(20);
me.checks.find((x) => x.hash === c.hash)!.status;             // "waiting" | "confirmed" | "denied" | "no_answer" | "send_failed"
```

Only `"confirmed"` means yes. `verifyReceipt(json)` checks a receipt offline.

`SoftwareSigner` keeps the key in memory. On phones, implement `Signer` with the platform keystore, as `app/src/platform/keys.ts` does. `Store` receives the device state, including link secrets: encrypt it.

**React Native:** Hermes has no WebAssembly. Point Metro to the CommonJS builds of `libsodium` and `libsodium-wrappers`, which include a JavaScript fallback, and provide `crypto.getRandomValues`. See `app/metro.config.js` and `app/src/polyfill.ts`.
