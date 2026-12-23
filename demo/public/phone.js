import { Device, ready, SoftwareSigner } from "@reallyyou/core";
const $ = (id) => document.getElementById(id);
await ready();
const uri = decodeURIComponent(location.hash.slice(1));
history.replaceState(null, "", "/phone");
const relayUrl = (await (await fetch("/api/state")).json()).relay;
const device = await Device.open({ signer: SoftwareSigner.generate(), relayUrl });

function ask(title, no, yes) {
  $("title").textContent = title;
  $("no").textContent = no;
  $("yes").textContent = yes;
  $("buttons").hidden = false;
  return new Promise((done) => { $("no").onclick = () => done(false); $("yes").onclick = () => done(true); }).finally(() => { $("buttons").hidden = true; });
}
function idle(text) {
  $("title").textContent = text;
  $("safety").hidden = $("rows").hidden = true;
}
device.subscribe(async (e) => {
  if (e.type === "link_added") {
    const l = device.links[0];
    $("safety").textContent = l.safetyCode;
    $("safety").hidden = false;
    const same = await ask("Does Demo Market have this safety code?", "No, different", "Yes, the same");
    await device.confirmSafetyCode(l.id, same);
    idle(same ? "Linked. Waiting for questions." : "Deleted.");
  }
  if (e.type === "incoming") {
    const { hash, request: r } = device.incoming.find((c) => c.hash === e.hash);
    $("rows").replaceChildren(...Object.entries({ Amount: `${r.fields.amount} ${r.fields.currency}`, To: r.fields.payee, For: r.fields.reason, "Asked by": r.fields.requested_by })
      .flatMap(([k, v]) => [Object.assign(document.createElement("dt"), { textContent: k }), Object.assign(document.createElement("dd"), { textContent: v })]));
    $("rows").hidden = false;
    const yes = await ask("Do you approve this payment?", "No, I do NOT approve", "Yes, I approve");
    await device.answer(hash, yes ? "yes" : "no");
    idle(yes ? "You said yes." : "You said no.");
  }
});
await device.acceptOffer(uri, "Demo Market");
for (;;) await device.poll(10).catch(() => new Promise((r) => setTimeout(r, 1000)));
