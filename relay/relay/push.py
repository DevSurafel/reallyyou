"""Wake-up pushes. The text is always the same and never contains the blob or anything about it."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from pathlib import Path
from typing import Any, Protocol

import httpx
import jwt

from .config import Config

log = logging.getLogger("relay.push")
TITLE = "ReallyYou"
BODY = "You have a new message. Open ReallyYou to see it."
TTL = 600


class Unregistered(Exception):
    """The push token is no longer valid and must be forgotten."""


class Provider(Protocol):
    async def send(self, token: str) -> None: ...


class Apns:
    def __init__(self, cfg: Config, sandbox: bool, client: httpx.AsyncClient | None = None) -> None:
        self._host = "https://api.sandbox.push.apple.com" if sandbox else "https://api.push.apple.com"
        self._key = Path(cfg.apns_key_file).read_text()
        self._kid, self._team, self._topic = cfg.apns_key_id, cfg.apns_team_id, cfg.apns_topic
        self._http = client or httpx.AsyncClient(http2=True, timeout=10)
        self._jwt: tuple[float, str] = (0, "")

    def _token(self) -> str:
        # Apple wants a token younger than an hour and not renewed more than once every 20 minutes.
        if time.time() - self._jwt[0] > 2400:
            now = int(time.time())
            self._jwt = (now, jwt.encode({"iss": self._team, "iat": now}, self._key, algorithm="ES256", headers={"kid": self._kid}))
        return self._jwt[1]

    async def send(self, token: str) -> None:
        r = await self._http.post(
            f"{self._host}/3/device/{token}",
            headers={
                "authorization": f"bearer {self._token()}", "apns-topic": self._topic, "apns-push-type": "alert",
                "apns-priority": "10", "apns-expiration": str(int(time.time()) + TTL), "apns-collapse-id": "reallyyou",
            },
            json={"aps": {"alert": {"title": TITLE, "body": BODY}, "sound": "default"}},
        )  # fmt: skip
        if r.status_code == 410 or (r.status_code == 400 and "BadDeviceToken" in r.text):
            raise Unregistered
        r.raise_for_status()


class Fcm:
    SCOPE = "https://www.googleapis.com/auth/firebase.messaging"

    def __init__(self, cfg: Config, client: httpx.AsyncClient | None = None, credentials: Any = None) -> None:
        if credentials is None:
            from google.oauth2 import service_account

            credentials = service_account.Credentials.from_service_account_file(  # type: ignore[no-untyped-call]
                cfg.fcm_service_account_file, scopes=[self.SCOPE]
            )
        self._cred = credentials
        project = json.loads(Path(cfg.fcm_service_account_file).read_text())["project_id"]
        self._url = f"https://fcm.googleapis.com/v1/projects/{project}/messages:send"
        self._http = client or httpx.AsyncClient(timeout=10)

    def _token(self) -> str:
        if not self._cred.valid:
            from google.auth.transport.requests import Request

            self._cred.refresh(Request())
        return str(self._cred.token)

    async def send(self, token: str) -> None:
        access = await asyncio.to_thread(self._token)
        r = await self._http.post(
            self._url,
            headers={"authorization": f"Bearer {access}"},
            json={
                "message": {
                    "token": token,
                    "notification": {"title": TITLE, "body": BODY},
                    "android": {
                        "priority": "HIGH", "ttl": f"{TTL}s", "collapse_key": "reallyyou",
                        "notification": {"channel_id": "checks", "tag": "reallyyou"},
                    },
                }
            },
        )  # fmt: skip
        if r.status_code == 404 or "UNREGISTERED" in r.text:
            raise Unregistered
        r.raise_for_status()


def providers(cfg: Config) -> dict[str, Provider]:
    """Only configured platforms are enabled. Without any, apps still receive messages while open."""
    out: dict[str, Provider] = {}
    if cfg.apns_key_file:
        out["apns"] = Apns(cfg, sandbox=False)
        out["apns_sandbox"] = Apns(cfg, sandbox=True)
    if cfg.fcm_service_account_file:
        out["fcm"] = Fcm(cfg)
    return out
