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
  const { uri, qr } = await post("/api/contact/invite");
  $("qr").innerHTML = qr; // SVG made by our own server from our own link
  $("phone").href = `/phone#${encodeURIComponent(uri)}`;
  $("invited").hidden = false;
};
$("confirm").onclick = async () => {
  const { ok } = await fetch("/api/contact/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: $("code").value }) }).then((r) => r.json());
  $("codemsg").textContent = ok ? "" : "That code is not right. The link was deleted. Make a new invite.";
  await refresh();
};
let verification = "";
document.addEventListener("reallyyou-result", (e) => {
  verification = e.detail.id;
  $("pay").disabled = e.detail.status !== "confirmed"; // convenience only: the server decides
});
$("tamper").onclick = async () => { await post("/api/orders/7/tamper"); await refresh(); };
$("pay").onclick = async () => {
  const r = await post("/api/orders/7/pay", { verification });
  $("result").hidden = false;
  $("result").className = `msg ${r.ok ? "yes" : "no"}`;
  $("result").textContent = r.ok ? "Paid. The signed receipt is stored." : `Stopped by the server. ${r.error}`;
};
await refresh();
