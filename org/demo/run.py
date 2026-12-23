"""Local end-to-end demo, no Slack or Telegram account needed.

Starts a real relay, a stand-in for the Telegram Bot API and the real org service, then runs Dana's request to the CFO.
Run: python org/demo/run.py     (needs: pip install ./python ./relay ./org)
"""

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
from reallyyou import Device, SoftwareSigner

updates, chat = [], []


class FakeTelegram(BaseHTTPRequestHandler):
    def do_POST(self):
        p = json.loads(self.rfile.read(int(self.headers["content-length"])))
        if self.path.endswith("/getUpdates"):
            for _ in range(20):
                new = [u for u in updates if u["update_id"] >= p["offset"]]
                if new:
                    break
                time.sleep(0.1)
            result = new
        else:
            chat.append((str(p["chat_id"]), p["text"]))
            result = {}
        body = json.dumps({"ok": True, "result": result}).encode()
        self.send_response(200)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def say(user: int, text: str) -> None:
    print(f"\n> {'Root' if user == 1 else 'Dana'}: {text}")
    updates.append({"update_id": len(updates) + 1, "message": {"from": {"id": user}, "chat": {"id": user, "type": "private"}, "text": text}})


def heard(part: str) -> str:
    for _ in range(150):
        for to, text in chat:
            if part in text:
                chat.remove((to, text))
                print(f"< bot to {to}: {text.splitlines()[0]}")
                return text
        time.sleep(0.1)
    sys.exit(f"the bot never said {part!r}; it said {chat}")


def main() -> None:
    tmp = Path(tempfile.mkdtemp())
    (tmp / "policy.yaml").write_text(
        "admins: ['1']\nmembers: {1: Root, 2: Dana}\nrules:\n"
        "  - {name: Large payments, type: money_transfer, currency: USD, above: 10000, approvers: [cfo], approvals: 1}\n"
        "other_currencies: {approvers: [cfo]}\n"
    )
    relay_url = "http://127.0.0.1:8181"
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeTelegram)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    relay = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "--factory", "relay.app:create_app", "--port", "8181", "--log-level", "warning"],
        env={**os.environ, "RELAY_DATABASE": str(tmp / "relay.db")},
    )
    try:
        for _ in range(100):
            try:
                httpx.get(relay_url + "/healthz")
                break
            except httpx.HTTPError:
                time.sleep(0.1)
        os.environ |= {"ORG_DATA": str(tmp / "org"), "ORG_POLICY": str(tmp / "policy.yaml"), "REALLYYOU_RELAY_URL": relay_url}
        from reallyyou_org.main import make_service
        from reallyyou_org.telegram import TelegramBot

        service, stop = make_service(), threading.Event()
        bot = TelegramBot(service, "demo")
        bot._url = f"http://127.0.0.1:{server.server_port}/"
        threading.Thread(target=service.loop, args=(stop,), daemon=True).start()
        threading.Thread(target=bot.loop, args=(stop,), daemon=True).start()

        say(1, "/pair 3 cfo")
        uri = next(w for w in heard("Open this link").split() if w.startswith("reallyyou:"))
        phone = Device(SoftwareSigner.generate("p256"), relay_url)
        phone.accept_offer(uri, "Acme bot")
        phone.poll(15)
        code = phone.links[0]["safety_code"]
        phone.confirm_safety_code(phone.links[0]["id"], True)
        say(1, f"/confirm cfo {code}")
        heard("cfo is ready")
        for amount, answer, want in (("48,000", "yes", "APPROVED"), ("95000", "no", "DENIED")):
            say(2, f'/pay {amount} USD to "ACME" for "invoice 1182"')
            heard("Asked cfo")
            phone.poll(15)
            c = phone.incoming[-1]
            print(f"  CFO's phone shows {c['request']['fields']} and the CFO presses {answer}")
            phone.answer(c["hash"], answer)
            heard(want)
        print("\nAudit log:\n" + service.export_csv())
        stop.set()
    finally:
        relay.terminate()


if __name__ == "__main__":
    main()
