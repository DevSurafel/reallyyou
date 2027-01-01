import "@reallyyou/widget";
const $ = (id) => document.getElementById(id);
const post = async (url, body = {}) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, ...(await r.json()) };
};
async function refresh() {
  const { order, contact } = await (await fetch("/api/state")).json();
  $("amount").textContent = `${Number(order.amount).toLocaleString("en")} ${order.currency}`;
  $("payee").textContent = order.payee;
  $("reason").textContent = order.reason;
  $("link").hidden = contact === "linked";
  $("verify").hidden = contact !== "linked";
}
$("invite").onclick = async () => {
  const { ok, uri, qr, error } = await post("/api/contact/invite").catch(() => ({ ok: false }));
  $("invitemsg").textContent = ok ? "" : (error ?? "The demo server is not answering. Is it still running?");
  $("invited").hidden = !ok;
  if (!ok) return;
  $("qr").innerHTML = qr; // SVG made by our own server from our own link
  $("phone").href = `/phone#${encodeURIComponent(uri)}`;
};
$("confirm").onclick = async () => {
  const { ok } = await fetch("/api/contact/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: $("code").value }) }).then((r) => r.json());
  $("codemsg").textContent = ok ? "" : "That code is not right. The link was deleted. Make a new invite.";
  await refresh();
};
let verification = "";
const widget = document.querySelector("reallyyou-verify");
document.addEventListener("reallyyou-result", (e) => {
  verification = e.detail.id;
  $("pay").disabled = e.detail.status !== "confirmed"; // convenience only: the server decides
});
$("tamper").onclick = async () => {
  await post("/api/orders/7/tamper");
  widget.reset(); // the yes was for the old details
  $("pay").disabled = true;
  $("force").hidden = !verification;
  $("result").hidden = true;
  await refresh();
};
$("pay").onclick = $("force").onclick = async () => {
  const r = await post("/api/orders/7/pay", { verification });
  $("result").hidden = false;
  $("result").className = `msg ${r.ok ? "yes" : "no"}`;
  $("result").textContent = r.ok ? "Paid. The signed receipt is stored." : `Stopped by the server. ${r.error}`;
};
await refresh();
