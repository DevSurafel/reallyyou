// Round trip of a check between two devices on this machine through a real relay, both long-polling as the app does.
// No person, no push, no phone. Usage: node eval/latency.mjs http://127.0.0.1:8080 [checks]
import { Device, SoftwareSigner } from "../packages/core/dist/index.js";
const [relayUrl, n = "20"] = process.argv.slice(2);
const now = () => performance.now();
const a = await Device.open({ signer: SoftwareSigner.generate(), relayUrl }), b = await Device.open({ signer: SoftwareSigner.generate(), relayUrl });
await b.acceptOffer(await a.createOffer("in_person", "Bob"), "Alice");
await a.poll();
await b.poll();
const id = a.links[0].id;
await a.confirmSafetyCode(id, true);
await b.confirmSafetyCode(id, true);
let stop = false;
const loops = [a, b].map(async (d) => { while (!stop) await d.poll(2); });
const arrived = [], total = [];
for (let i = 0; i < Number(n); i++) {
  // At most 5 requests per contact in 10 minutes are shown, so the test empties that counter.
  b.state.links[0].recent = [];
  const start = now();
  await new Promise((done) => {
    const offB = b.subscribe((e) => { if (e.type === "incoming") { arrived.push(now() - start); offB(); void b.answer(e.hash, "yes"); } });
    const offA = a.subscribe((e) => { if (e.type === "result") { total.push(now() - start); offA(); done(); } });
    void a.check(id, { type: "presence" });
  });
  await new Promise((r) => setTimeout(r, 2100)); // stays under the relay's rate limits
}
stop = true;
await Promise.all(loops);
const q = (xs, p) => [...xs].sort((x, y) => x - y)[Math.min(xs.length - 1, Math.floor(p * xs.length))].toFixed(0);
for (const [name, xs] of [["request on the other device", arrived], ["answer verified", total]]) console.log(`${name}: median ${q(xs, 0.5)} ms, p95 ${q(xs, 0.95)} ms, max ${q(xs, 1)} ms (n=${xs.length})`);
