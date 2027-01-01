/**
 * <reallyyou-verify start="/api/orders/7/verify" contact="Abel"></reallyyou-verify>
 *
 * POST {start}      -> { id, status, expiresAt }
 * GET  {start}/{id} -> { id, status, expiresAt }
 *
 * The page never says what is being confirmed: the server decides that from its own records. The element fires
 * "reallyyou-result" with { id, status }. That event only updates the page. The server must check again before it acts.
 */
type Status = "idle" | "starting" | "waiting" | "confirmed" | "denied" | "no_answer" | "send_failed";

const TEXT: Record<Status, (who: string) => string> = {
  idle: () => "Verify with ReallyYou",
  starting: () => "Sending…",
  waiting: (w) => `⏳ Asking ${w} on their own phone…`,
  confirmed: (w) => `✅ ${w} confirmed this exact request`,
  denied: (w) => `⛔ ${w} said no`,
  no_answer: (w) => `⏳ No answer from ${w}. This is not a yes.`,
  send_failed: () => "⏳ Could not send the check. Nothing is confirmed.",
};
const STYLE = `
:host{display:block;font:600 17px/1.4 system-ui,sans-serif}
button,p{box-sizing:border-box;width:100%;margin:0;padding:14px 18px;border-radius:10px;border:2px solid #0A4D68;font:inherit;text-align:left}
button{background:#0A4D68;color:#fff;cursor:pointer}button:focus-visible{outline:3px solid #0A4D68;outline-offset:3px}
p{background:#fff;color:#4A5560;border-color:#4A5560}p[data-s=confirmed]{color:#0B6B3A;border-color:#0B6B3A}p[data-s=denied]{color:#B3201E;border-color:#B3201E}
button.again{margin-top:8px;background:#fff;color:#0A4D68}`;

export class ReallyYouVerify extends (globalThis.HTMLElement ?? (class {} as typeof HTMLElement)) {
  private state: Status = "idle";
  private checkId = "";
  private timer = 0;
  /** Goes up with every check and reset, so that a late reply about an older one is ignored. */
  private round = 0;
  static observedAttributes = ["start"];

  connectedCallback(): void {
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this.draw();
  }
  disconnectedCallback(): void {
    clearTimeout(this.timer);
  }
  attributeChangedCallback(_: string, before: string | null): void {
    if (before !== null) this.reset();
  }
  /** Call this whenever the details on your page change: an old green tick must not stand beside new details. */
  reset(): void {
    clearTimeout(this.timer);
    this.round++;
    this.checkId = "";
    this.state = "idle";
    if (this.shadowRoot) this.draw();
  }
  private get url(): string {
    return (this.getAttribute("start") ?? "").replace(/\/$/, "");
  }
  private set(status: Status): void {
    if (status === this.state) return;
    this.state = status;
    this.draw();
    if (status !== "idle" && status !== "starting" && status !== "waiting") {
      this.dispatchEvent(new CustomEvent("reallyyou-result", { bubbles: true, composed: true, detail: { id: this.checkId, status } }));
    }
  }
  private async call(method: "GET" | "POST", url: string): Promise<void> {
    const round = this.round;
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, ...(method === "POST" ? { body: "{}" } : {}) });
    if (!r.ok) throw new Error(String(r.status));
    const v = (await r.json()) as { id: string; status: string };
    if (round !== this.round) return;
    this.checkId = v.id;
    // An unknown status must never look like a confirmation.
    this.set(v.status in TEXT && v.status !== "idle" ? (v.status as Status) : "send_failed");
  }
  private async begin(): Promise<void> {
    const round = ++this.round;
    this.set("starting");
    try {
      await this.call("POST", this.url);
      if (round === this.round) this.watch();
    } catch {
      if (round === this.round) this.set("send_failed");
    }
  }
  private watch(): void {
    if (this.state !== "waiting") return;
    const round = this.round;
    this.timer = window.setTimeout(async () => {
      await this.call("GET", `${this.url}/${encodeURIComponent(this.checkId)}`).catch(() => undefined); // keep waiting through a network drop
      if (round === this.round) this.watch();
    }, 1500);
  }
  private draw(): void {
    const root = this.shadowRoot!, who = this.getAttribute("contact") ?? "your contact";
    const style = document.createElement("style");
    style.textContent = STYLE;
    const button = (label: string, cls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.textContent = label;
      b.addEventListener("click", () => void this.begin());
      return b;
    };
    if (this.state === "idle") return root.replaceChildren(style, button(TEXT.idle(who)));
    const p = document.createElement("p");
    p.setAttribute("role", "status");
    p.dataset.s = this.state;
    p.textContent = TEXT[this.state](who);
    root.replaceChildren(style, p, ...(this.state === "no_answer" || this.state === "send_failed" ? [button("Try again", "again")] : []));
  }
}
if (globalThis.customElements && !customElements.get("reallyyou-verify")) customElements.define("reallyyou-verify", ReallyYouVerify);
