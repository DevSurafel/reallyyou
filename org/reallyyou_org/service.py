"""Platform-independent logic: people, checks, policies and the audit log."""

from __future__ import annotations

import csv
import hmac
import io
import json
import logging
import sqlite3
import threading
import time
from collections.abc import Callable
from typing import Any

from reallyyou import Device, ReallyYouError
from reallyyou.crypto import Signer
from reallyyou.relay import RelayTransport
from reallyyou.request import check_fields

from .commands import HELP, Command, CommandError
from .policy import Policy, Rule

log = logging.getLogger("reallyyou.org")

SCHEMA = """
CREATE TABLE IF NOT EXISTS person (alias TEXT PRIMARY KEY, platform_id TEXT UNIQUE NOT NULL, link_id TEXT, status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS job (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, platform TEXT NOT NULL, requester TEXT NOT NULL, requester_name TEXT NOT NULL,
  type TEXT NOT NULL, fields TEXT NOT NULL, rules TEXT NOT NULL, reply TEXT NOT NULL, status TEXT NOT NULL, finished_at INTEGER);
CREATE TABLE IF NOT EXISTS ask (
  hash TEXT PRIMARY KEY, job INTEGER NOT NULL REFERENCES job(id), alias TEXT NOT NULL, status TEXT NOT NULL, answered_at INTEGER);
"""
# reply(job row) is called once, when a job is decided.
Reply = Callable[[dict[str, Any], str], None]


class SqliteStore:
    """The bot's ReallyYou device state, in the same file but on its own connection.

    The device saves while it holds its own lock, so sharing the service lock here could deadlock.
    """

    def __init__(self, database: str) -> None:
        self._db, self._lock = sqlite3.connect(database, check_same_thread=False, isolation_level=None), threading.Lock()
        self._db.execute("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)")

    def load(self) -> str | None:
        with self._lock:
            row = self._db.execute("SELECT v FROM kv WHERE k='device'").fetchone()
            return str(row[0]) if row else None

    def save(self, state: str) -> None:
        with self._lock:
            self._db.execute("INSERT INTO kv VALUES ('device', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (state,))


class OrgService:
    def __init__(self, policy: Policy, signer: Signer, relay_url: str, database: str = ":memory:",
                 relay: RelayTransport | None = None, now: Callable[[], int] = lambda: int(time.time())) -> None:  # fmt: skip
        self.policy, self._now = policy, now
        self._lock = threading.RLock()
        self._db = sqlite3.connect(database, check_same_thread=False, isolation_level=None)
        self._db.row_factory = sqlite3.Row
        self._db.executescript(SCHEMA)
        self.replies: dict[str, Reply] = {}
        self.device = Device(signer, relay_url, SqliteStore(database), relay, now, self._event)

    def _rows(self, sql: str, *args: object) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(r) for r in self._db.execute(sql, args).fetchall()]

    # ---- commands ----
    def run(self, platform: str, user: str, user_name: str, reply_to: str, c: Command) -> str:
        """Handles one command and returns the immediate, private answer."""
        try:
            match c.name:
                case "help":
                    return HELP
                case "people":
                    people = self._rows("SELECT alias, status FROM person ORDER BY alias")
                    return "\n".join(f"{p['alias']}: {_STATUS[p['status']]}" for p in people) or "Nobody is paired yet."
                case "pair" | "confirm" | "unpair":
                    if user not in self.policy.admins:
                        return "Only an admin can do that."
                    return {"pair": self._pair, "confirm": self._confirm, "unpair": self._unpair}[c.name](c)
                case "check":
                    return self._check(platform, user, user_name, reply_to, c)
                case _:
                    return self._request(platform, user, user_name, reply_to, c)
        except CommandError as e:
            return str(e)
        except ReallyYouError as e:
            if e.code in ("bad_field", "bad_message"):
                return "Those details cannot be sent. Use a plain amount such as 48000 or 99.50, a currency code such as USD, and shorter text."
            log.warning("command failed: %s", e.code)
            return "The check could not be sent. Nothing is confirmed. Try again, or call them on a known number."

    def _pair(self, c: Command) -> str:
        with self._lock:
            uri = self.device.create_offer("remote", c.alias)
            self._db.execute("DELETE FROM person WHERE platform_id=? AND alias<>?", (c.person, c.alias))
            self._db.execute(
                "INSERT INTO person VALUES (?,?,NULL,'invited') ON CONFLICT(alias) DO UPDATE SET platform_id=excluded.platform_id, link_id=NULL, status='invited'",
                (c.alias, c.person),
            )
        return (
            f"Open this link on {c.alias}'s phone, with ReallyYou installed. It works once, for 24 hours:\n{uri}\n"
            f"Then meet them, or call them on a known number, and ask for the safety code on their screen. Type: confirm {c.alias} CODE"
        )

    def _confirm(self, c: Command) -> str:
        with self._lock:
            found = self._rows("SELECT * FROM person WHERE alias=?", c.alias)
            p = found[0] if found else {"status": "missing"}
            if p["status"] != "to_confirm":
                return f"There is nothing to confirm for {c.alias}. Their phone must open the invite link first."
            link = next(x for x in self.device.links if x["id"] == p["link_id"])
            same = hmac.compare_digest(link["safety_code"].replace(" ", ""), c.code)
            self.device.confirm_safety_code(p["link_id"], same)
            if same:
                self._db.execute("UPDATE person SET status='ready' WHERE alias=?", (c.alias,))
                return f"{c.alias} is ready. Ask them to press “Yes, the same” only if you both saw this code."
            self._db.execute("DELETE FROM person WHERE alias=?", (c.alias,))
            return "The codes are different, so the pairing was deleted. Someone may be interfering. Pair again, in person."

    def _unpair(self, c: Command) -> str:
        with self._lock:
            for p in self._rows("SELECT link_id FROM person WHERE alias=? AND link_id IS NOT NULL", c.alias):
                self.device.remove_link(p["link_id"])
            n = self._db.execute("DELETE FROM person WHERE alias=?", (c.alias,)).rowcount
        return f"{c.alias} was removed." if n else f"{c.alias} is not paired."

    def _find(self, who: str) -> dict[str, Any] | None:
        rows = self._rows("SELECT * FROM person WHERE alias=? OR platform_id=?", who, who)
        return rows[0] if rows else None

    def _check(self, platform: str, user: str, name: str, reply_to: str, c: Command) -> str:
        p = self._find(c.person)
        if not p or p["status"] != "ready":
            return "That person is not paired with ReallyYou yet. Ask an admin to pair them."
        if p["platform_id"] == user:
            return "You cannot check yourself."
        self._start(platform, user, name, reply_to, c, [Rule("Direct check", c.type, (p["alias"],), 1)])
        return f"Asked {p['alias']}. Wait for the answer before you act. No answer is not a yes."

    def _request(self, platform: str, user: str, name: str, reply_to: str, c: Command) -> str:
        check_fields(c.type, c.fields)
        rules = self.policy.matching(c.type, c.fields)
        if not rules:
            return "The policy does not require a check for this. Nobody was asked, and nothing is confirmed."
        asked = self._start(platform, user, name, reply_to, c, rules)
        return f"Asked {', '.join(asked)} under: {', '.join(r.name for r in rules)}. Wait for the result before you act."

    def _start(self, platform: str, user: str, name: str, reply_to: str, c: Command, rules: list[Rule]) -> list[str]:
        ready = {p["alias"]: p for p in self._rows("SELECT * FROM person WHERE status='ready'") if p["platform_id"] != user}
        for r in rules:
            if sum(a in ready for a in r.approvers) < r.approvals:
                raise CommandError(f"“{r.name}” needs {r.approvals} approval(s), but not enough of its approvers are paired (you do not count). Nothing was sent.")
        people = list(dict.fromkeys(a for r in rules for a in r.approvers if a in ready))
        fields = c.fields | {"requested_by": name}
        check_fields(c.type, fields)
        stored = json.dumps([{"name": r.name, "approvers": r.approvers, "approvals": r.approvals} for r in rules])
        sent = []
        with self._lock:
            job = self._db.execute(
                "INSERT INTO job(created_at, platform, requester, requester_name, type, fields, rules, reply, status) VALUES (?,?,?,?,?,?,?,?,'waiting')",
                (self._now(), platform, user, name, c.type, json.dumps(fields), stored, reply_to),
            ).lastrowid
            for a in people:
                try:
                    h = self.device.check(ready[a]["link_id"], c.type, fields, "slack" if platform == "slack" else "telegram", self.policy.expires)
                except ReallyYouError as e:
                    if e.code in ("bad_field", "bad_message", "too_large"):
                        raise
                    log.warning("could not ask an approver: %s", e.code)
                    continue
                self._db.execute("INSERT INTO ask VALUES (?,?,?,'waiting',NULL)", (h, job, a))
                sent.append(a)
            if any(sum(a in sent for a in r.approvers) < r.approvals for r in rules):
                self._db.execute("UPDATE job SET status='not_sent', finished_at=? WHERE id=?", (self._now(), job))
                raise ReallyYouError("relay", "not enough approvers could be reached")
        return sent

    # ---- results ----
    def _event(self, e: dict[str, Any]) -> None:
        if e["type"] == "link_added":
            with self._lock:
                self._db.execute("UPDATE person SET link_id=?, status='to_confirm' WHERE alias=? AND status='invited'", (e["link_id"], e["name"]))
        elif e["type"] == "key_changed":
            with self._lock:
                self._db.execute("UPDATE person SET status='key_changed' WHERE link_id=?", (e["link_id"],))
        elif e["type"] == "result":
            self._settle(e["hash"], e["status"])

    def _settle(self, hash_: str, status: str) -> None:
        with self._lock:
            self._db.execute("UPDATE ask SET status=?, answered_at=? WHERE hash=? AND status='waiting'", (status, self._now(), hash_))
            jobs = self._rows("SELECT job.* FROM job JOIN ask ON ask.job=job.id WHERE ask.hash=? AND job.status='waiting'", hash_)
        for j in jobs:
            self._decide(j)

    def _decide(self, job: dict[str, Any]) -> None:
        asks = self._rows("SELECT * FROM ask WHERE job=?", job["id"])
        yes = {a["alias"] for a in asks if a["status"] == "confirmed"}
        still = {a["alias"] for a in asks if a["status"] == "waiting"}
        no = [a["alias"] for a in asks if a["status"] == "denied"]
        rules = json.loads(job["rules"])
        if no:
            status, text = "denied", f"⛔ DENIED. {', '.join(no)} said no. Do not go ahead, and tell your security contact if you did not expect this."
        elif all(len(yes & set(r["approvers"])) >= r["approvals"] for r in rules):
            status, text = "approved", f"✅ APPROVED by {', '.join(sorted(yes))}, on their own phone(s), for exactly this request."
        elif any(len((yes | still) & set(r["approvers"])) < r["approvals"] for r in rules):
            status, text = "no_answer", "⏳ NO ANSWER in time. This is not a yes. Do not go ahead. Call them on a known number."
        else:
            return
        with self._lock:
            done = self._db.execute("UPDATE job SET status=?, finished_at=? WHERE id=? AND status='waiting'", (status, self._now(), job["id"])).rowcount
        if done and (reply := self.replies.get(job["platform"])):
            try:
                reply(job, f"{text}\n{describe(job)}")
            except Exception as e:  # noqa: BLE001 - the decision is stored; a chat outage must not stop the others
                log.warning("could not post a result: %s", type(e).__name__)

    def tick(self, wait: int = 0) -> None:
        """Receives answers and expires old checks. Call in a loop."""
        self.device.poll(wait)
        for a in self._rows("SELECT hash FROM ask WHERE status='waiting'"):
            if self.device.get_check(a["hash"])["status"] == "no_answer":
                self._settle(a["hash"], "no_answer")

    def loop(self, stop: threading.Event) -> None:
        while not stop.is_set():
            try:
                self.tick(10)
            except Exception as e:  # noqa: BLE001 - keep serving after a relay outage
                log.warning("relay loop: %s", type(e).__name__)
                stop.wait(5)

    # ---- audit ----
    def export_csv(self) -> str:
        out = io.StringIO()
        w = csv.writer(out)
        w.writerow(["job", "created_at", "requester", "requester_id", "type", "details", "rules", "decision", "finished_at", "approver", "answer", "answered_at", "request_hash"])
        for r in self._rows("SELECT job.*, ask.alias, ask.status AS answer, ask.answered_at, ask.hash FROM job LEFT JOIN ask ON ask.job=job.id ORDER BY job.id, ask.alias"):
            rules = "; ".join(x["name"] for x in json.loads(r["rules"]))
            row = [r["id"], _iso(r["created_at"]), r["requester_name"], r["requester"], r["type"], describe(r), rules, r["status"], _iso(r["finished_at"]),
                   r["alias"], r["answer"], _iso(r["answered_at"]), r["hash"]]  # fmt: skip
            w.writerow([_cell(x) for x in row])
        return out.getvalue()

    def export_receipts(self) -> str:
        return json.dumps(self.device.receipts, indent=2, ensure_ascii=False)


_STATUS = {
    "invited": "invited, link not opened yet", "to_confirm": "waiting for an admin to confirm the safety code",
    "ready": "ready", "key_changed": "NOT verified: new phone or key, pair again",
}  # fmt: skip


def describe(job: dict[str, Any]) -> str:
    f: dict[str, str] = json.loads(job["fields"])
    if job["type"] == "money_transfer":
        what = f"Payment: {f['amount']} {f['currency']} to {f['payee']}"
    elif job["type"] == "bank_detail_change":
        what = f"New bank details for {f['payee']}: {f['new_details']}"
    else:
        what = f.get("detail", job["type"])
    return what + (f", for {f['reason']}" if f.get("reason") else "") + f" (asked by {f['requested_by']})"


def _iso(t: int | None) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t)) if t else ""


def _cell(v: Any) -> Any:
    """Stops spreadsheets from running text that starts like a formula."""
    return "'" + v if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r") else v
