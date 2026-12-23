"""Telegram bot over the plain Bot API with long polling, so no public address is needed."""

from __future__ import annotations

import logging
import re
import threading
from typing import Any

import httpx

from .commands import HELP, CommandError, parse
from .service import OrgService

log = logging.getLogger("reallyyou.telegram")
COMMANDS = {"check": "check", "pay": "pay", "bankchange": "bank-change", "people": "people", "pair": "pair", "confirm": "confirm", "unpair": "unpair"}


class TelegramBot:
    def __init__(self, service: OrgService, token: str, http: httpx.Client | None = None) -> None:
        self._service, self._http, self._offset = service, http or httpx.Client(timeout=40), 0
        self._url = f"https://api.telegram.org/bot{token}/"
        service.replies["telegram"] = self._result

    def _call(self, method: str, **params: Any) -> Any:
        try:
            r = self._http.post(self._url + method, json=params).json()
        except (httpx.HTTPError, ValueError) as e:
            # The address holds the bot token, so the original error must not be logged or chained.
            raise RuntimeError(f"Telegram {method} failed: {type(e).__name__}") from None
        if not r.get("ok"):
            raise RuntimeError(f"Telegram {method} refused: {r.get('error_code')}")
        return r["result"]

    def _send(self, chat: str, text: str) -> None:
        self._call("sendMessage", chat_id=chat, text=text[:4000], link_preview_options={"is_disabled": True})  # plain text: no markup to abuse

    def _result(self, job: dict[str, Any], text: str) -> None:
        self._send(job["requester"], text)
        if self._service.policy.telegram_chat:
            self._send(self._service.policy.telegram_chat, text)

    def handle(self, update: dict[str, Any]) -> None:
        m = update.get("message") or {}
        user, chat, text = str(m.get("from", {}).get("id", "")), m.get("chat", {}), m.get("text", "")
        match = re.match(r"/([A-Za-z]+)(?:@\w+)?(?:\s+|$)(.*)", text, re.S)
        if not user or not match:
            return
        name, rest = match[1].lower(), match[2]
        if name == "whoami":
            return self._send(str(chat["id"]), f"Your Telegram ID is {user}")
        who = self._service.policy.members.get(user)
        if who is None:
            return self._send(user, "This bot is private. Send /whoami and give the number to your admin.") if chat.get("type") == "private" else None
        try:
            line = COMMANDS[name] + " " + rest if name in COMMANDS else "help"
            answer = self._service.run("telegram", user, who, user, parse(line))
        except CommandError as e:
            answer = str(e)
        if answer == HELP:
            answer = re.sub(r"(?m)^(check|pay|bank-change|people)", lambda x: "/" + x[1].replace("-", ""), HELP).replace("Admins: pair", "Admins: /pair")
            answer = answer.replace(", confirm", ", /confirm").replace(", unpair", ", /unpair") + "\n/whoami"
        try:
            self._send(user, answer)  # always in private, also when asked in a group
        except RuntimeError:
            self._send(str(chat["id"]), "I can only answer you in private. Open a chat with me, press Start, and try again.")

    def loop(self, stop: threading.Event) -> None:
        while not stop.is_set():
            try:
                for u in self._call("getUpdates", offset=self._offset, timeout=25, allowed_updates=["message"]):
                    self._offset = u["update_id"] + 1
                    try:
                        self.handle(u)
                    except RuntimeError as e:
                        log.warning("%s", e)
            except RuntimeError as e:
                log.warning("%s", e)
                stop.wait(5)
