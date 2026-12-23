// The other phone, scripted. Used by the Maestro flows and the browser test.
//   node app/e2e/peer.mjs <relay url> <state dir> [relay url as the app sees it]
// An emulator reaches this computer as 10.0.2.2, so both phones must use that address in what they exchange.
// Writes <dir>/invite.txt, then <dir>/code.txt (safety code). Answers checks: "no" when the payee contains DENY, nothing when it contains
// SILENT, otherwise "yes". When <dir>/ask exists it sends a check to the app and writes the outcome to <dir>/asked.txt.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { Device, HttpRelay, SoftwareSigner } from "../../packages/core/dist/index.js";

const [relayUrl, dir, publicUrl = relayUrl] = process.argv.slice(2);
const relay = new HttpRelay((url, init) => fetch(String(url).replace(publicUrl, relayUrl), init));
mkdirSync(dir, { recursive: true });
const out = (f, s) => writeFileSync(`${dir}/${f}`, s);
for (let i = 0; i < 60; i++) if (await fetch(`${relayUrl}/healthz`).then((r) => r.ok, () => false)) break; else await new Promise((r) => setTimeout(r, 500));
const mum = await Device.open({ signer: SoftwareSigner.generate(), relayUrl: publicUrl, relay });
let asked = null;
mum.subscribe((e) => {
  if (e.type === "link_added") {
    const l = mum.links.find((x) => x.id === e.linkId);
    out("code.txt", l.safetyCode);
    void mum.confirmSafetyCode(l.id, true);
    console.log("paired, code", l.safetyCode);
  }
  if (e.type === "incoming") {
    const c = mum.incoming.find((x) => x.hash === e.hash), text = JSON.stringify(c.request.fields);
    console.log("asked", c.request.type, text);
    if (!text.includes("SILENT")) void mum.answer(e.hash, text.includes("DENY") ? "no" : "yes");
  }
  if (e.type === "result" && e.hash === asked) out("asked.txt", e.status);
});
out("invite.txt", await mum.createOffer("remote", "App"));
for (;;) {
  try {
    await mum.poll(2);
  } catch (e) {
    console.log("relay:", e.message);
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (existsSync(`${dir}/ask`) && mum.links[0]?.status === "verified") {
    rmSync(`${dir}/ask`);
    const c = await mum.check(mum.links[0].id, { type: "money_transfer", channel: "phone_call", fields: { amount: "25000", currency: "ETB", payee: "account ending 4471", reason: "rent" } });
    asked = c.hash;
    console.log("sent a check");
  }
}
