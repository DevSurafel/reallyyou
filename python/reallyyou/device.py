"""A ReallyYou device for servers and bots: pairs, asks, answers and keeps receipts. Thread-safe."""

from __future__ import annotations

import json
import os
import threading
import time
from collections.abc import Callable
from functools import partial
from pathlib import Path
from typing import Protocol

from . import envelope, pairing
from .crypto import Signer, fingerprint
from .encoding import Obj, fail
from .errors import ReallyYouError
from .relay import HttpRelay, RelayTransport
from .request import DEFAULT_TTL, build_receipt, build_request, check_fresh, request_hash, sign_answer, verify_answer
from .words import check_words, words_at

MAX_REQUESTS = 5
REQUEST_WINDOW = 600


class Store(Protocol):
    def load(self) -> str | None: ...
    def save(self, state: str) -> None: ...


class MemoryStore:
    def __init__(self) -> None:
        self.value: str | None = None

    def load(self) -> str | None:
        return self.value

    def save(self, state: str) -> None:
        self.value = state


class FileStore:
    """Atomic writes with mode 0600. Holds link secrets: keep the directory private."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)

    def load(self) -> str | None:
        return self.path.read_text() if self.path.exists() else None

    def save(self, state: str) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
            f.write(state)
            f.flush()
            os.fsync(f.fileno())
        tmp.replace(self.path)


class Device:
    def __init__(self, signer: Signer, relay_url: str, store: Store | None = None, relay: RelayTransport | None = None,
                 now: Callable[[], int] = lambda: int(time.time()), on_event: Callable[[Obj], None] | None = None) -> None:  # fmt: skip
        self._signer, self._relay_url, self._store = signer, relay_url, store or MemoryStore()
        self._relay: RelayTransport = relay or HttpRelay()
        self._now, self._on_event = now, on_event or (lambda e: None)
        self._lock = threading.RLock()
        self.fingerprint = fingerprint(signer.public_key)
        saved = self._store.load()
        self._s: Obj = json.loads(saved) if saved else {
            "v": 1, "box": None, "offers": [], "accepts": [], "links": [], "outgoing": [], "incoming": [], "seen": {}, "receipts": []}  # fmt: skip
        if self._s.setdefault("me", self.fingerprint) != self.fingerprint:
            fail("bad_key", "this state belongs to another identity key; restore that key or start with empty state")

    def _save(self) -> None:
        self._store.save(json.dumps(self._s))

    def _box(self) -> Obj:
        with self._lock:
            if self._s["box"] is None:
                self._s["box"] = self._relay.create_mailbox(self._relay_url)
                self._save()
            box: Obj = self._s["box"]
            return box

    # ---- views ----
    @property
    def links(self) -> list[Obj]:
        with self._lock:
            keep = ("id", "name", "status", "trust", "safety_code")
            return [{k: x[k] for k in keep} for x in self._s["links"]]

    def get_check(self, hash_: str) -> Obj:
        with self._lock:
            c: Obj = dict(self._find(self._s["outgoing"], hash=hash_))
            if c["status"] == "waiting" and self._now() >= c["request"]["expires_at"]:
                c["status"] = "no_answer"
            return c

    @property
    def incoming(self) -> list[Obj]:
        with self._lock:
            return [dict(x) for x in self._s["incoming"]]

    @property
    def receipts(self) -> list[Obj]:
        with self._lock:
            return list(self._s["receipts"])

    @staticmethod
    def _find(items: list[Obj], **want: str) -> Obj:
        for x in items:
            if all(x[k] == v for k, v in want.items()):
                return x
        fail("not_found", "not found")

    def _verified(self, link_id: str) -> Obj:
        x = self._find(self._s["links"], id=link_id)
        if x["status"] != "verified":
            fail("link_not_verified", "this contact is not verified")
        return x

    # ---- pairing ----
    def create_offer(self, mode: str, name: str) -> str:
        box = self._box()
        with self._lock:
            s = pairing.create_offer(mode, self._signer.public_key, box["relay"], box["mailbox"], self._now())
            self._s["offers"].append({"state": s, "name": name})
            self._save()
            return pairing.offer_to_uri(s["offer"])

    def accept_offer(self, uri: str, name: str) -> None:
        offer = pairing.offer_from_uri(uri, self._now())
        box = self._box()
        with self._lock:
            state, msg = pairing.accept_offer(offer, self._signer, box["relay"], box["mailbox"], self._now())
            self._s["accepts"].append({"state": state, "name": name})
            self._save()
        self._relay.send(offer["relay"], offer["mailbox"], envelope.seal_message(offer["ek"], {"t": "pair_accept", **msg}))

    def _add_link(self, r: pairing.PairResult, ek: Obj, name: str) -> Obj:
        fp = fingerprint(r.peer_key)
        same = [x for x in self._s["links"] if x["peer_fp"] == fp or x["name"].casefold() == name.casefold()]
        self._s["links"].append({
            "id": r.link_id, "name": name, "status": "confirm_code", "trust": r.mode, "safety_code": r.safety_code, "secret": r.secret,
            "peer_key": r.peer_key, "peer_fp": fp, "relay": r.peer_relay, "mailbox": r.peer_mailbox, "ek": ek,
            "replaces": [x["id"] for x in same], "recent": [],
        })  # fmt: skip
        return {"type": "link_added", "link_id": r.link_id, "name": name, "replaces_key": any(x["peer_fp"] != fp for x in same)}

    def confirm_safety_code(self, link_id: str, matches: bool) -> None:
        with self._lock:
            x = self._find(self._s["links"], id=link_id)
            if x["status"] != "confirm_code":
                fail("wrong_link", "nothing to confirm")
            drop = set(x["replaces"]) if matches else {link_id}
            if matches:
                x["status"], x["replaces"] = "verified", []
            self._s["links"] = [y for y in self._s["links"] if y["id"] not in drop]
            self._save()

    def remove_link(self, link_id: str) -> None:
        with self._lock:
            self._s["links"] = [x for x in self._s["links"] if x["id"] != link_id]
            self._save()

    # ---- checks ----
    def check(self, link_id: str, type_: str, fields: dict[str, str], channel: str = "other", ttl: int = DEFAULT_TTL) -> str:
        """Sends a check and returns its hash. Poll, then read get_check(hash)["status"]."""
        with self._lock:
            link = self._verified(link_id)
            r = build_request(type_, fields, channel, self.fingerprint, link["peer_fp"], self._now(), ttl)
            c = {"hash": request_hash(r), "link_id": link_id, "request": r, "status": "waiting"}
            self._s["outgoing"].append(c)
            self._save()
        try:
            self._send(link, {"t": "check_request", "request": r})
        except ReallyYouError:
            with self._lock:
                c["status"] = "send_failed"
                self._save()
            raise
        return str(c["hash"])

    def answer(self, hash_: str, answer: str) -> None:
        with self._lock:
            c = self._find(self._s["incoming"], hash=hash_)
            if c["status"] != "waiting":
                fail("replayed", "already answered")
            link = self._verified(c["link_id"])
            self._send(link, {"t": "check_answer", **sign_answer(c["request"], answer, self._signer, self._now())})
            c["status"] = answer
            self._save()

    def report_impersonation(self, hash_: str) -> None:
        with self._lock:
            c = self._find(self._s["incoming"], hash=hash_)
            self._send(self._verified(c["link_id"]), {"t": "impersonation_report", "request_hash": hash_, "at": self._now()})

    def _send(self, link: Obj, m: Obj) -> None:
        self._relay.send(link["relay"], link["mailbox"], envelope.seal_link_message(link["secret"], link["id"], self.fingerprint, m))

    # ---- offline words ----
    def my_words(self, link_id: str) -> list[str]:
        with self._lock:
            return words_at(self._verified(link_id)["secret"], self.fingerprint, self._now())

    def check_their_words(self, link_id: str, spoken: str) -> bool:
        with self._lock:
            x = self._verified(link_id)
            return check_words(x["secret"], x["peer_fp"], spoken, self._now())

    # ---- receiving ----
    def poll(self, wait: int = 0) -> int:
        """Fetches and handles waiting messages. Anything that does not verify is dropped."""
        box = self._box()
        handled = 0
        for message_id, blob in self._relay.fetch(box, wait):
            event: Obj | None = None
            with self._lock:
                try:
                    event = self._handle(blob)
                    handled += 1
                except ReallyYouError as e:
                    if e.code in ("relay", "rate_limited"):
                        raise
                now = self._now()
                self._s["seen"] = {h: t for h, t in self._s["seen"].items() if t >= now}
                self._s["offers"] = [o for o in self._s["offers"] if o["state"]["offer"]["expires_at"] > now]
                self._s["accepts"] = [a for a in self._s["accepts"] if a["state"]["offer"]["expires_at"] > now]
                self._save()
            self._relay.ack(box, message_id)
            if event:
                self._on_event(event)
        return handled

    def _handle(self, blob: bytes) -> Obj:
        for link in self._s["links"]:
            m = _attempt(partial(envelope.open_link_message, link["secret"], link["id"], link["peer_fp"], blob))
            if m:
                return self._handle_link(link, m)
        for o in self._s["offers"]:
            m = _attempt(partial(envelope.open_sealed, o["state"]["ek"], blob))
            if m:
                return self._handle_accept(o, m)
        for a in self._s["accepts"]:
            m = _attempt(partial(envelope.open_sealed, a["state"]["ek"], blob))
            if m:
                if m["t"] != "pair_confirm":
                    fail("bad_message", "unexpected message")
                r = pairing.complete_accept(a["state"], m)
                self._s["accepts"].remove(a)
                return self._add_link(r, a["state"]["ek"], a["name"])
        for link in self._s["links"]:
            m = _attempt(partial(envelope.open_sealed, link["ek"], blob))
            if m:
                if m["t"] != "key_change" or m["link_id"] != link["id"] or fingerprint(m["new_ik"]) == link["peer_fp"]:
                    fail("bad_message", "unexpected message")
                link["status"] = "key_changed"
                return {"type": "key_changed", "link_id": link["id"], "name": link["name"]}
        fail("decrypt_failed", "message is not for this device")

    def _handle_accept(self, o: Obj, m: Obj) -> Obj:
        if m["t"] != "pair_accept":
            fail("bad_message", "unexpected message")
        result, reply = pairing.confirm_accept(o["state"], m, self._signer, self._now())
        # Sent before the state changes: if the relay is down, the next poll starts again.
        self._relay.send(result.peer_relay, result.peer_mailbox, envelope.seal_message(result.peer_ek, {"t": "pair_confirm", **reply}))
        self._s["offers"].remove(o)
        return self._add_link(result, o["state"]["ek"], o["name"])

    def _handle_link(self, link: Obj, m: Obj) -> Obj:
        now = self._now()
        if link["status"] != "verified":
            fail("link_not_verified", "contact is not verified")
        if m["t"] == "impersonation_report":
            self._find(self._s["outgoing"], hash=m["request_hash"], link_id=link["id"])
            return {"type": "impersonation_report", "link_id": link["id"], "hash": m["request_hash"]}
        if m["t"] == "check_request":
            r, h = m["request"], request_hash(m["request"])
            if (r["asker"], r["asked"]) != (link["peer_fp"], self.fingerprint):
                fail("wrong_link", "request is for another link")
            check_fresh(r, now)
            if h in self._s["seen"]:
                fail("replayed", "request was already received")
            self._s["seen"][h] = r["expires_at"]
            link["recent"] = [t for t in link["recent"] if t > now - REQUEST_WINDOW]
            if len(link["recent"]) >= MAX_REQUESTS:
                return {"type": "too_many_requests", "link_id": link["id"]}
            link["recent"].append(now)
            self._s["incoming"].append({"hash": h, "link_id": link["id"], "request": r, "status": "waiting"})
            return {"type": "incoming", "hash": h}
        c = self._find(self._s["outgoing"], hash=m["answer"]["request_hash"], link_id=link["id"])
        if c["status"] != "waiting":
            fail("replayed", "already answered")
        if now >= c["request"]["expires_at"]:
            fail("expired", "answer came too late")
        verdict = verify_answer(c["request"], m["answer"], m["sig"], link["peer_key"])
        c["status"] = "confirmed" if verdict == "yes" else "denied"
        self._s["receipts"].append(build_receipt(c["request"], m["answer"], m["sig"], link["peer_key"], now))
        return {"type": "result", "hash": c["hash"], "status": c["status"]}


def _attempt(fn: Callable[[], Obj]) -> Obj | None:
    try:
        return fn()
    except ReallyYouError as e:
        if e.code in ("decrypt_failed", "bad_encoding"):
            return None
        raise
