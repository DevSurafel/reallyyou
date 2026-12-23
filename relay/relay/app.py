import asyncio
import base64
import contextlib
import logging
import re
import secrets
import time
from collections import defaultdict
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field

from .config import Config
from .limits import RateLimiter
from .push import Provider, Unregistered, providers
from .store import Store

log = logging.getLogger("relay")
BLOB_BYTES = 2088
MAX_BODY = 8192


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s: str, length: int) -> bytes | None:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", s) or len(s) % 4 == 1:
        return None
    b = base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    return b if len(b) == length and b64u(b) == s else None


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Blob(Strict):
    blob: str = Field(max_length=4000)


class Push(Strict):
    platform: Literal["apns", "apns_sandbox", "fcm"]
    token: str = Field(min_length=8, max_length=512, pattern=r"^[A-Za-z0-9:_\-]+$")


def create_app(cfg: Config | None = None, push: dict[str, Provider] | None = None, now: Callable[[], float] = time.time) -> FastAPI:
    cfg = cfg or Config()
    store = Store(cfg.database)
    senders = providers(cfg) if push is None else push
    waiting: dict[int, set[asyncio.Event]] = defaultdict(set)
    tasks: set[asyncio.Task[None]] = set()
    lim_new = RateLimiter(cfg.mailboxes_per_hour, 3600)
    lim_ip = RateLimiter(cfg.sends_per_minute_ip, 60)
    lim_box = RateLimiter(cfg.sends_per_minute_mailbox, 60)
    lim_push = RateLimiter(cfg.pushes_per_minute_mailbox, 60)

    def oldest() -> int:
        return int(now()) - cfg.retention_seconds

    async def sweep() -> None:
        while True:
            t = int(now())
            await run_in_threadpool(store.purge, oldest(), t - cfg.idle_days * 86_400, t - 7 * 86_400)
            await asyncio.sleep(300)

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        task = asyncio.create_task(sweep())
        yield
        task.cancel()
        await asyncio.gather(task, *tasks, return_exceptions=True)  # let wake-up pushes finish
        store.close()

    app = FastAPI(title="ReallyYou relay", version="0.1.0", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.store = store

    @app.middleware("http")
    async def guard(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        # Counted while reading, so a missing or false content-length does not help.
        body = b""
        async for chunk in request.stream():
            body += chunk
            if len(body) > MAX_BODY:
                return Response(status_code=413)
        request._body = body  # Starlette replays this to the endpoint
        response = await call_next(request)
        response.headers["cache-control"] = "no-store"
        response.headers["access-control-allow-origin"] = "*"
        return response

    def client_ip(request: Request) -> str:
        return request.client.host if request.client else "unknown"

    def address(mailbox: str) -> bytes:
        a = unb64u(mailbox, 32)
        if a is None:
            raise HTTPException(404)
        return a

    def owner(mailbox: str, authorization: Annotated[str, Header()] = "") -> int:
        token = unb64u(authorization.removeprefix("Bearer "), 32)
        box = store.authenticate(address(mailbox), token, int(now())) if token else None
        if box is None:
            raise HTTPException(401)
        return box

    Owner = Annotated[int, Depends(owner)]

    @app.get("/healthz")
    def health() -> dict[str, str]:
        store.ping()
        return {"status": "ok"}

    @app.options("/{path:path}")
    def preflight(path: str) -> Response:
        # Browser SDKs may call any relay. No cookies are used, so this grants nothing by itself.
        allow = {"access-control-allow-methods": "GET, POST, PUT, DELETE", "access-control-allow-headers": "authorization, content-type"}
        return Response(status_code=204, headers=allow)

    @app.post("/v1/mailboxes", status_code=201)
    def create(request: Request) -> dict[str, str]:
        if not lim_new.allow(client_ip(request)):
            raise HTTPException(429)
        a, t = secrets.token_bytes(32), secrets.token_bytes(32)
        store.create(a, t, int(now()))
        return {"mailbox": b64u(a), "token": b64u(t)}

    @app.delete("/v1/mailboxes/{mailbox}", status_code=204)
    def delete(box: Owner) -> None:
        store.delete(box)

    @app.put("/v1/mailboxes/{mailbox}/push", status_code=204)
    def set_push(box: Owner, body: Push) -> None:
        store.set_push(box, body.platform, body.token)

    @app.delete("/v1/mailboxes/{mailbox}/push", status_code=204)
    def delete_push(box: Owner) -> None:
        store.set_push(box, None, None)

    async def wake(box: int) -> None:
        target = await run_in_threadpool(store.get_push, box)
        sender = senders.get(target[0]) if target else None
        if not target or not sender or not lim_push.allow(box):
            return
        try:
            await sender.send(target[1])
        except Unregistered:
            await run_in_threadpool(store.clear_push, box, target[1])
        except Exception as e:  # noqa: BLE001 - a push failure must not lose the stored message
            log.warning("push failed: %s", type(e).__name__)

    @app.post("/v1/mailboxes/{mailbox}/messages", status_code=202)
    async def send(mailbox: str, body: Blob, request: Request) -> dict[str, str]:
        if not lim_ip.allow(client_ip(request)):
            raise HTTPException(429)
        blob = unb64u(body.blob, BLOB_BYTES)
        if blob is None:
            raise HTTPException(422)
        box = await run_in_threadpool(store.find, address(mailbox))
        if box is None:
            raise HTTPException(404)
        if not lim_box.allow(box) or not await run_in_threadpool(store.add, box, blob, int(now()), cfg.max_queue):
            raise HTTPException(429)
        for e in waiting.get(box, ()):
            e.set()
        task = asyncio.create_task(wake(box))
        tasks.add(task)
        task.add_done_callback(tasks.discard)
        return {"status": "stored"}

    @app.get("/v1/mailboxes/{mailbox}/messages")
    async def fetch(box: Owner, wait: Annotated[int, Query(ge=0, le=25)] = 0) -> dict[str, list[dict[str, str]]]:
        event = asyncio.Event()
        waiting[box].add(event)
        try:
            found = await run_in_threadpool(store.messages, box, oldest())
            if not found and wait:
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(event.wait(), wait)
                found = await run_in_threadpool(store.messages, box, oldest())
        finally:
            waiting[box].discard(event)
            if not waiting[box]:
                del waiting[box]
        return {"messages": [{"id": str(i), "blob": b64u(b)} for i, b in found]}

    @app.delete("/v1/mailboxes/{mailbox}/messages/{message}", status_code=204)
    def ack(box: Owner, message: int) -> None:
        store.ack(box, message)

    return app
