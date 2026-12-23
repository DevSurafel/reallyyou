from __future__ import annotations

import logging
import re

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from slack_sdk import WebClient
from slack_sdk.errors import SlackApiError
from slack_sdk.signature import SignatureVerifier
from slack_sdk.webhook import WebhookClient
from starlette.background import BackgroundTask
from starlette.responses import JSONResponse, Response

from .commands import CommandError, parse
from .service import OrgService

log = logging.getLogger("reallyyou.slack")


def escape(s: str) -> str:
    """Slack's three control characters. Also stops <!channel> and disguised links."""
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def add_slack(app: FastAPI, service: OrgService, signing_secret: str, team_id: str, client: WebClient, webhook: type[WebhookClient] = WebhookClient) -> None:
    verifier = SignatureVerifier(signing_secret)

    def private(user: str, response_url: str, text: str) -> None:
        # response_url works for 30 minutes and checks last at most 25. If it fails, use a direct message.
        if not response_url.startswith("https://hooks.slack.com/"):
            raise ValueError("unexpected response_url")
        r = webhook(response_url).send(text=escape(text), response_type="ephemeral", replace_original=False)
        if r.status_code != 200:
            client.chat_postMessage(channel=user, text=escape(text))

    def result(job: dict[str, str], text: str) -> None:
        private(job["requester"], job["reply"], text)
        if service.policy.slack_channel:
            client.chat_postMessage(channel=service.policy.slack_channel, text=escape(text), unfurl_links=False)

    service.replies["slack"] = result

    def name_of(user: str) -> str:
        try:
            u = client.users_info(user=user)["user"]
            name = str(u.get("real_name") or u.get("name") or "")
        except SlackApiError:
            name = ""
        clean = re.sub(r"[\x00-\x1f\x7f-\x9f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]", "", name).strip()[:25]
        return f"{clean} ({user})" if clean else user

    def work(user: str, text: str, response_url: str) -> None:
        try:
            command = parse(_unescape(text))
            answer = service.run("slack", user, name_of(user), response_url, command)
        except CommandError as e:
            answer = str(e)
        try:
            private(user, response_url, answer)
        except Exception as e:  # noqa: BLE001 - nothing else can be told to the user
            log.warning("could not answer in Slack: %s", type(e).__name__)

    @app.post("/slack/command")
    async def command(request: Request) -> Response:
        body = await request.body()
        if not verifier.is_valid_request(body, dict(request.headers)):
            raise HTTPException(401)
        form = await request.form()
        if form.get("team_id") != team_id:
            raise HTTPException(403)
        user, text, url = (str(form.get(k, "")) for k in ("user_id", "text", "response_url"))
        # Slack wants an answer within 3 seconds, so the work happens after this reply.
        task = BackgroundTask(run_in_threadpool, work, user, text, url)
        return JSONResponse({"response_type": "ephemeral", "text": "Working on it…"}, background=task)


def _unescape(text: str) -> str:
    # Real mentions arrive as <@U123>. A typed "<@U123>" arrives as &lt;@U123&gt; and must not become one.
    parts = re.split(r"(<@[A-Z0-9]+(?:\|[^>]*)?>)", text)
    return "".join(p if i % 2 else p.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&") for i, p in enumerate(parts))
