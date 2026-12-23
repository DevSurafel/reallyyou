import csv
import hashlib
import hmac
import importlib.util
import io
import json
import time
from pathlib import Path
from urllib.parse import urlencode

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from reallyyou import Device, SoftwareSigner, verify_receipt

from reallyyou_org.commands import HELP, CommandError, parse
from reallyyou_org.policy import PolicyError, load
from reallyyou_org.policy import parse as parse_policy
from reallyyou_org.service import OrgService
from reallyyou_org.slack import add_slack, escape
from reallyyou_org.telegram import TelegramBot

ROOT = Path(__file__).parents[1]
spec = importlib.util.spec_from_file_location("core_tests", ROOT.parent / "python" / "tests" / "test_device.py")
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)

POLICY = """
admins: [UADMIN, "1"]
members: {1: Root, 2: Dana}
log: {slack_channel: CLOG, telegram_chat: -100}
rules:
  - {name: Large payments, type: money_transfer, currency: USD, above: 10000, approvers: [cfo, ceo], approvals: 1}
  - {name: Bank changes, type: bank_detail_change, approvers: [cfo, ceo], approvals: 2}
other_currencies: {approvers: [cfo], approvals: 1}
"""


class World:
    def __init__(self):
        self.t, self.relay, self.out = 1_766_480_000, core.FakeRelay(), []
        self.s = OrgService(parse_policy(POLICY), SoftwareSigner.generate(), "https://r.test", relay=self.relay, now=lambda: self.t)
        self.s.replies["test"] = lambda job, text: self.out.append(text)
        self.phones = {}

    def run(self, text, user="U2", name="Dana"):
        return self.s.run("test", user, name, "reply", parse(text))

    def pair(self, alias, uid):
        answer = self.run(f"pair <@{uid}|x> {alias}", "UADMIN")
        phone = Device(SoftwareSigner.generate("p256"), "https://r.test", relay=self.relay, now=lambda: self.t)
        phone.accept_offer(next(w for w in answer.split() if w.startswith("reallyyou:")), "Acme bot")
        self.s.tick()
        phone.poll()
        code = phone.links[0]["safety_code"]
        phone.confirm_safety_code(phone.links[0]["id"], True)
        self.phones[alias] = phone
        return self.run(f"confirm {alias} {code}", "UADMIN")

    def answer(self, alias, what):
        p = self.phones[alias]
        p.poll()
        c = next(c for c in p.incoming if c["status"] == "waiting")
        p.answer(c["hash"], what)
        self.s.tick()
        return c["request"]


@pytest.fixture
def w():
    w = World()
    assert "ready" in w.pair("cfo", "UCFO")
    assert "ready" in w.pair("ceo", "UCEO")
    return w


def test_check_yes(w):
    assert "Asked cfo" in w.run('check <@UCFO> "Approve wire 48,000 USD to vendor ACME, invoice 1182"')
    r = w.answer("cfo", "yes")
    assert r["fields"] == {"detail": "Approve wire 48,000 USD to vendor ACME, invoice 1182", "requested_by": "Dana"}
    assert w.out[0].startswith("✅ APPROVED by cfo")
    assert "invoice 1182" in w.out[0]
    assert verify_receipt(json.loads(w.s.export_receipts())[0]) == "yes"


def test_check_no_and_silence(w):
    w.run("check cfo “Reset my password”")
    w.answer("cfo", "no")
    assert w.out[0].startswith("⛔ DENIED")
    w.run('check cfo "again"')
    w.t += 601
    w.s.tick()
    assert w.out[1].startswith("⏳ NO ANSWER")
    assert "not a yes" in w.out[1]


def test_payment_policy(w):
    assert "does not require" in w.run('pay 10000 USD to "ACME" for "x"')
    assert "Asked cfo, ceo under: Large payments" in w.run('pay 10,000.01 USD to "ACME" for "invoice 1182"')
    w.answer("ceo", "yes")
    assert "APPROVED by ceo" in w.out[0]
    assert "Asked cfo under: Other currencies" in w.run('pay 1 EUR to "ACME"')


def test_two_approvals_and_one_no(w):
    w.run('bank-change "ACME" to "IBAN 99" for "email"')
    w.answer("cfo", "yes")
    assert w.out == []
    w.answer("ceo", "yes")
    assert "APPROVED by ceo, cfo" in w.out[0]
    w.run('bank-change "ACME" to "IBAN 98"')
    w.answer("cfo", "yes")
    w.answer("ceo", "no")
    assert w.out[1].startswith("⛔")


def test_requester_cannot_approve_own_request(w):
    assert "cannot check yourself" in w.run('check cfo "x"', "UCFO")
    assert "Nothing was sent" in w.run('bank-change "ACME" to "IBAN 99"', "UCFO")
    assert "Asked ceo under" in w.run('pay 50000 USD to "Me"', "UCFO")


def test_pairing_needs_admin_and_the_right_code():
    w = World()
    assert "Only an admin" in w.run("pair <@UCFO> cfo")
    assert "not paired" in w.run('check cfo "x"')
    assert "nothing to confirm" in w.run("confirm cfo 111 111 111", "UADMIN")
    uri = w.run("pair <@UCFO> cfo", "UADMIN").split()
    phone = Device(SoftwareSigner.generate(), "https://r.test", relay=w.relay, now=lambda: w.t)
    phone.accept_offer(next(x for x in uri if x.startswith("reallyyou:")), "bot")
    w.s.tick()
    assert "safety code" in w.run("people")
    assert "not paired" in w.run('check cfo "x"')
    code = w.s.device.links[0]["safety_code"]
    wrong = ("1" if code[0] != "1" else "2") + code[1:]
    assert "codes are different" in w.run(f"confirm cfo {wrong}", "UADMIN")
    assert w.run("people") == "Nobody is paired yet."


def test_key_change_and_unpair(w):
    link = w.s.device._s["links"][0]
    note = {"t": "key_change", "link_id": link["id"], "new_ik": SoftwareSigner.generate().public_key}
    w.relay.inject(w.s.device._s["box"]["mailbox"], core.envelope.seal_message(link["ek"]["pk"], note))
    w.s.tick()
    assert "cfo: NOT verified" in w.run("people")
    assert "not paired" in w.run('check cfo "x"')
    assert "was removed" in w.run("unpair ceo", "UADMIN")
    assert "is not paired" in w.run("unpair ceo", "UADMIN")


def test_relay_down_is_not_a_confirmation(w):
    w.relay.down = True
    assert "Nothing is confirmed" in w.run('check cfo "x"')
    assert w.s._rows("SELECT status FROM job") == [{"status": "not_sent"}]


def test_bad_details(w):
    assert "cannot be sent" in w.run('pay lots USD to "ACME"')
    assert "cannot be sent" in w.run(f'check cfo "{"x" * 400}"')


def test_csv_is_safe_and_complete(w):
    w.run('pay 20000 USD to "=HYPERLINK(1)" for "a,b"', name="=cmd()")
    w.answer("cfo", "yes")
    rows = list(csv.DictReader(io.StringIO(w.s.export_csv())))
    assert [(r["approver"], r["answer"], r["decision"]) for r in rows] == [("ceo", "waiting", "approved"), ("cfo", "confirmed", "approved")]
    assert rows[0]["requester"] == "'=cmd()"
    assert "=HYPERLINK(1)" in rows[0]["details"]
    assert not rows[0]["details"].startswith("=")


@pytest.mark.parametrize("text", ["", "help"])
def test_help(text):
    assert parse(text).name == "help"


@pytest.mark.parametrize("text", ["check", 'check cfo "open', "pay 5 USD ACME", "nonsense", "pair <@U1> bad/name", "unpair"])
def test_bad_commands(text):
    with pytest.raises(CommandError):
        parse(text)


@pytest.mark.parametrize(
    "text",
    [
        "[]", "surprise: 1", "rules: [{type: nope, approvers: [a]}]", "rules: [{type: bank_detail_change, approvers: [a], approvals: 2}]",
        "rules: [{type: bank_detail_change, approvers: [a, a], approvals: 2}]", "rules: [{type: money_transfer, approvers: [a]}]",
        "rules: [{type: money_transfer, currency: USD, approvers: [a]}]", "expires_minutes: 60", "rules: [x]",
        "rules: [{type: access_change, approvers: [a], aprovals: 1}]",
    ],
)  # fmt: skip
def test_bad_policies(text):
    with pytest.raises(PolicyError):
        parse_policy(text)


def test_example_policy_loads():
    assert len(load(ROOT / "policy.example.yaml").rules) == 2


# ---- Slack ----
class FakeSlack:
    def __init__(self):
        self.posts = []

    def users_info(self, user):
        return {"user": {"real_name": "Dana <!channel>"}}

    def chat_postMessage(self, **kw):
        self.posts.append(kw)


@pytest.fixture
def slack(w):
    api, hooks = FakeSlack(), []

    class Hook:
        def __init__(self, url):
            self.url = url

        def send(self, **kw):
            hooks.append(kw)
            return type("R", (), {"status_code": 200})()

    app = FastAPI()
    add_slack(app, w.s, "secret", "T1", api, Hook)
    c = TestClient(app)

    def post(text, secret="secret", age=0, team="T1", user="U2"):
        body = urlencode({"team_id": team, "user_id": user, "text": text, "response_url": "https://hooks.slack.com/commands/1/2"})
        ts = str(int(time.time()) - age)
        sig = "v0=" + hmac.new(secret.encode(), f"v0:{ts}:{body}".encode(), hashlib.sha256).hexdigest()
        h = {"x-slack-request-timestamp": ts, "x-slack-signature": sig, "content-type": "application/x-www-form-urlencoded"}
        return c.post("/slack/command", content=body, headers=h)

    return post, hooks, api


def test_slack_flow(w, slack):
    post, hooks, api = slack
    r = post('check <@UCFO|cfo> "Approve wire &amp; pay &lt;ACME&gt;"')
    assert r.json()["response_type"] == "ephemeral"
    assert "Asked cfo" in hooks[0]["text"]
    asked = w.answer("cfo", "yes")
    assert asked["fields"] == {"detail": "Approve wire & pay <ACME>", "requested_by": "Dana <!channel> (U2)"}
    assert asked["channel"] == "slack"
    assert "APPROVED" in hooks[1]["text"]
    assert hooks[1]["response_type"] == "ephemeral"
    assert api.posts[0]["channel"] == "CLOG"
    assert "<!channel>" not in api.posts[0]["text"]
    post('check "unclosed')
    assert "quote" in hooks[2]["text"]


def test_slack_rejects_forgeries(slack):
    post, hooks, _ = slack
    assert post("people", secret="wrong").status_code == 401
    assert post("people", age=600).status_code == 401
    assert post("people", team="T2").status_code == 403
    assert hooks == []


def test_slack_escape_and_typed_mention(w, slack):
    assert escape("<@U1> & <!here>") == "&lt;@U1&gt; &amp; &lt;!here&gt;"
    post, hooks, _ = slack
    post('check &lt;@UCFO&gt; "x"')
    assert "Asked cfo" in hooks[0]["text"]


# ---- Telegram ----
@pytest.fixture
def tg(w):
    sent, blocked = [], set()

    def handler(req):
        p = json.loads(req.content)
        if str(p.get("chat_id")) in blocked:
            return httpx.Response(403, json={"ok": False, "error_code": 403})
        sent.append((str(p["chat_id"]), p["text"]))
        return httpx.Response(200, json={"ok": True, "result": {}})

    bot = TelegramBot(w.s, "TOKEN", httpx.Client(transport=httpx.MockTransport(handler)))
    return (lambda text, user=2, chat=2, kind="private": bot.handle({"message": {"from": {"id": user}, "chat": {"id": chat, "type": kind}, "text": text}})), sent, blocked


def test_telegram_flow(w, tg):
    say, sent, blocked = tg
    say('/check@reallyyou_bot cfo "Pay ACME"', chat=-5, kind="supergroup")
    assert sent[-1][0] == "2"
    assert "Asked cfo" in sent[-1][1]
    assert w.answer("cfo", "yes")["fields"]["requested_by"] == "Dana"
    assert [c for c, _ in sent[-2:]] == ["2", "-100"]
    say("/start")
    assert "/check PERSON" in sent[-1][1]
    say('/bankchange "ACME" to "IBAN 1"')
    assert "Asked cfo, ceo" in sent[-1][1]
    say("/pair 77 boss", user=1)
    assert "reallyyou://pair" in sent[-1][1]
    say("/confirm")
    assert "Commands:" in sent[-1][1]
    blocked.add("2")
    say("/people", chat=-5, kind="group")
    assert sent[-1] == ("-5", "I can only answer you in private. Open a chat with me, press Start, and try again.")


def test_telegram_strangers(tg):
    say, sent, _ = tg
    say('/check cfo "x"', user=99, chat=99)
    assert "private" in sent[-1][1]
    n = len(sent)
    say('/check cfo "x"', user=99, chat=-5, kind="group")
    say("hello")
    assert len(sent) == n
    say("/whoami", user=99, chat=99)
    assert sent[-1][1] == "Your Telegram ID is 99"


def test_telegram_errors_never_show_the_token(w):
    def boom(req):
        raise httpx.ConnectError(f"cannot reach {req.url}")

    bot = TelegramBot(w.s, "TOKEN", httpx.Client(transport=httpx.MockTransport(boom)))
    with pytest.raises(RuntimeError) as e:
        bot._send("1", "x")
    assert "TOKEN" not in str(e.value)
    assert e.value.__cause__ is None
    assert e.value.__suppress_context__


def test_help_lists_commands():
    assert "check PERSON" in HELP
