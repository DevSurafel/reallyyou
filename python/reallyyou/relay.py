from __future__ import annotations

from typing import Any, Protocol

import httpx

from .encoding import Obj, b64u, unb64u
from .errors import ReallyYouError


class RelayTransport(Protocol):
    def create_mailbox(self, relay: str) -> Obj: ...
    def send(self, relay: str, mailbox: str, blob: bytes) -> None: ...
    def fetch(self, box: Obj, wait: int = 0) -> list[tuple[str, bytes]]: ...
    def ack(self, box: Obj, message_id: str) -> None: ...


class HttpRelay:
    def __init__(self, client: httpx.Client | None = None) -> None:
        self._http = client or httpx.Client(timeout=15, follow_redirects=False)

    def _call(self, method: str, url: str, token: str | None = None, **kw: Any) -> Any:
        headers = {"authorization": f"Bearer {token}"} if token else {}
        try:
            r = self._http.request(method, url, headers=headers, **kw)
        except httpx.HTTPError as e:
            raise ReallyYouError("relay", "relay unreachable") from e
        if r.status_code == 429:
            raise ReallyYouError("rate_limited", "the relay is rate limiting this device")
        if not r.is_success:
            raise ReallyYouError("relay", f"relay answered {r.status_code}")
        return None if r.status_code == 204 else r.json()

    @staticmethod
    def _box(relay: str, mailbox: str) -> str:
        return f"{relay.rstrip('/')}/v1/mailboxes/{mailbox}"

    def create_mailbox(self, relay: str) -> Obj:
        r = self._call("POST", f"{relay.rstrip('/')}/v1/mailboxes")
        unb64u(r["mailbox"], 32)
        unb64u(r["token"], 32)
        return {"relay": relay, "mailbox": r["mailbox"], "token": r["token"]}

    def send(self, relay: str, mailbox: str, blob: bytes) -> None:
        self._call("POST", f"{self._box(relay, mailbox)}/messages", json={"blob": b64u(blob)})

    def fetch(self, box: Obj, wait: int = 0) -> list[tuple[str, bytes]]:
        r = self._call("GET", f"{self._box(box['relay'], box['mailbox'])}/messages", box["token"], params={"wait": wait}, timeout=15 + wait)
        out = []
        for m in r["messages"]:
            try:
                out.append((str(m["id"]), unb64u(m["blob"])))
            except ReallyYouError:
                out.append((str(m["id"]), b""))
        return out

    def ack(self, box: Obj, message_id: str) -> None:
        self._call("DELETE", f"{self._box(box['relay'], box['mailbox'])}/messages/{message_id}", box["token"])
