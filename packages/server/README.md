# @reallyyou/server

Lets your server ask an account owner's trusted contact to confirm one exact action. Apache-2.0. Node.js 20+.

```ts
import { FileStore, signerFromFile, Verifier } from "@reallyyou/server";

const verifier = await Verifier.open({
  serviceName: "Example Bank", relayUrl: "https://relay.example",
  signer: await signerFromFile("data/identity.key"),
  store: new FileStore("data/device.json"), dataStore: new FileStore("data/verifier.json"),
});
void verifier.listen(new AbortController().signal);

// 1. Link a contact, once per account
const link = await verifier.invite(accountId);           // show as a QR code
await verifier.confirmContact(accountId, codeFromTheirPhone);

// 2. Ask. Build the action from your own records, never from the browser
const action = { type: "money_transfer", fields: { amount: "42000", currency: "ETB", payee: "…0912" } } as const;
const { id } = await verifier.start(accountId, action);

// 3. Right before you act, with the action as it is now
if (!(await verifier.consume(accountId, id, action))) throw new Error("not confirmed");
```

`consume` is true once, only for the same action, within 10 minutes of the answer.

Pair it with [`@reallyyou/widget`](../widget) and see [`demo/`](../../demo) for a full example.

**Your side:** sign users in again before `invite`, check that `id` belongs to the signed-in account (all methods take the account for this), rate-limit `start`, and run one process per identity key. `FileStore` keeps everything in one JSON file and suits small volumes. For more, implement `Store` on your database.
