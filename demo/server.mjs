// Demo marketplace. Shows how a server uses @reallyyou/server. One fixed account, no login: do not copy that part.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileStore, signerFromFile, Verifier } from "@reallyyou/server";
import QRCode from "qrcode";

const PORT = Number(process.env.PORT ?? 8200), RELAY = process.env.RELAY_URL ?? "http://127.0.0.1:8080";
const data = process.env.DEMO_DATA ?? mkdtempSync(join(tmpdir(), "reallyyou-demo-"));
const verifier = await Verifier.open({
  serviceName: "Demo Market", relayUrl: RELAY, signer: await signerFromFile(join(data, "identity.key")),
  store: new FileStore(join(data, "device.json")), dataStore: new FileStore(join(data, "verifier.json")),
});
void verifier.listen(new AbortController().signal);

const ACCOUNT = "almaz";
const order = { amount: "42000", currency: "ETB", payee: "Kebede T., account ending 0912", reason: "Order 7: used laptop", paid: false };
/** Always built from the server's own record, at the moment it is needed. */
const action = () => ({ type: "money_transfer", fields: { amount: order.amount, currency: order.currency, payee: order.payee, reason: order.reason } });

const api = {
  "GET /api/state": async () => ({ order, contact: verifier.contactStatus(ACCOUNT), relay: RELAY }),
  "POST /api/contact/invite": async () => {
    const uri = await verifier.invite(ACCOUNT);
    return { uri, qr: await QRCode.toString(uri, { type: "svg", errorCorrectionLevel: "L", margin: 1 }) };
  },
  "POST /api/contact/confirm": async (body) => ({ ok: await verifier.confirmContact(ACCOUNT, String(body.code ?? "")) }),
  "POST /api/orders/7/verify": async () => verifier.start(ACCOUNT, action()),
  // Demo only: plays the part of an attacker or a bug that changes the payee after the contact said yes.
  "POST /api/orders/7/tamper": async () => ({ payee: (order.payee = "Mallory, account ending 6666") }),
  "POST /api/orders/7/pay": async (body) => {
    if (order.paid || !(await verifier.consume(ACCOUNT, String(body.verification ?? ""), action()))) return [403, { error: "This exact payment was not confirmed." }];
    order.paid = true;
    return { paid: true, receipt: verifier.receipt(ACCOUNT, body.verification) };
  },
};
const files = { "/": ["public/market.html", "text/html"], "/phone": ["public/phone.html", "text/html"], "/market.js": ["dist/market.js", "text/javascript"], "/phone.js": ["dist/phone.js", "text/javascript"], "/style.css": ["public/style.css", "text/css"] };

createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  const send = (code, body, type = "application/json") => res.writeHead(code, {
    "content-type": `${type}; charset=utf-8`, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    "content-security-policy": `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${new URL(RELAY).origin}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  }).end(body);
  try {
    if (req.method === "GET" && Object.hasOwn(files, path)) return send(200, await readFile(join(import.meta.dirname, files[path][0])), files[path][1]);
    // A JSON content type forces a CORS preflight, which this server does not answer, so other sites cannot post here.
    if (req.method === "POST" && !/^application\/json/.test(req.headers["content-type"] ?? "")) return send(415, "{}");
    let raw = "";
    for await (const c of req) if ((raw += c).length > 10_000) return send(413, "{}");
    const status = /^\/api\/orders\/7\/verify\/([\w-]+)$/.exec(path);
    if (req.method === "GET" && status) {
      const v = verifier.get(ACCOUNT, status[1]);
      return send(v ? 200 : 404, JSON.stringify(v));
    }
    const route = `${req.method} ${path}`;
    if (!Object.hasOwn(api, route)) return send(404, "{}");
    const out = await api[route](raw ? JSON.parse(raw) : {});
    return Array.isArray(out) ? send(out[0], JSON.stringify(out[1])) : send(200, JSON.stringify(out));
  } catch (e) {
    console.error(e.message);
    const relay = { relay: `The relay at ${RELAY} is not answering. Start it, then try again.`, rate_limited: "Too many tries. The relay is limiting this computer. Wait a few minutes." }[e.code];
    return send(relay ? 502 : 500, JSON.stringify({ error: `${relay ?? "Something went wrong."} Nothing is confirmed.` }));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Demo marketplace: http://127.0.0.1:${PORT}   relay: ${RELAY}`));
