import json
import sqlite3
import threading
import time

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat
from fastapi.testclient import TestClient

from relay.app import BLOB_BYTES, b64u, create_app
from relay.config import Config
from relay.limits import RateLimiter
from relay.push import Apns, Fcm, Unregistered, providers

BLOB = b64u(b"\x07" * BLOB_BYTES)


class FakePush:
    def __init__(self):
        self.sent, self.error = [], None

    async def send(self, token):
        self.sent.append(token)
        if self.error:
            raise self.error


@pytest.fixture
def world(tmp_path):
    class W:
        t, push, path = 1_766_480_000, FakePush(), str(tmp_path / "r.db")

    w = W()
    w.cfg = Config(database=w.path, max_queue=5, sends_per_minute_mailbox=20, pushes_per_minute_mailbox=3)
    w.app = create_app(w.cfg, {"fcm": w.push}, lambda: w.t)
    with TestClient(w.app) as c:
        w.c = c
        yield w


def new(w):
    r = w.c.post("/v1/mailboxes")
    assert r.status_code == 201
    b = r.json()
    return f"/v1/mailboxes/{b['mailbox']}", {"authorization": f"Bearer {b['token']}"}


def test_send_fetch_ack(world):
    url, auth = new(world)
    assert world.c.post(url + "/messages", json={"blob": BLOB}).status_code == 202
    [m] = world.c.get(url + "/messages", headers=auth).json()["messages"]
    assert m["blob"] == BLOB
    assert world.c.delete(f"{url}/messages/{m['id']}", headers=auth).status_code == 204
    assert world.c.get(url + "/messages", headers=auth).json() == {"messages": []}


def test_reading_needs_the_token(world):
    url, auth = new(world)
    other_url, other_auth = new(world)
    world.c.post(url + "/messages", json={"blob": BLOB})
    [m] = world.c.get(url + "/messages", headers=auth).json()["messages"]
    for h in ({}, {"authorization": "Bearer x"}, other_auth):
        assert world.c.get(url + "/messages", headers=h).status_code == 401
        assert world.c.delete(url, headers=h).status_code == 401
        assert world.c.put(url + "/push", headers=h, json={"platform": "fcm", "token": "12345678"}).status_code == 401
    assert world.c.delete(f"{other_url}/messages/{m['id']}", headers=other_auth).status_code == 204
    assert len(world.c.get(url + "/messages", headers=auth).json()["messages"]) == 1


@pytest.mark.parametrize("blob", ["", "AAAA", b64u(b"x" * (BLOB_BYTES + 1)), BLOB + "=", BLOB[:-1] + "!"])
def test_only_whole_blobs(world, blob):
    url, _ = new(world)
    assert world.c.post(url + "/messages", json={"blob": blob}).status_code == 422


def test_unknown_and_oversized(world):
    url, _ = new(world)
    assert world.c.post(f"/v1/mailboxes/{b64u(bytes(32))}/messages", json={"blob": BLOB}).status_code == 404
    assert world.c.post("/v1/mailboxes/zz/messages", json={"blob": BLOB}).status_code == 404
    assert world.c.post(url + "/messages", content=b"x" * 9000).status_code == 413
    assert world.c.post(url + "/messages", json={"blob": BLOB, "from": "Bob"}).status_code == 422
    assert world.c.post(url + "/messages", content=iter([b"x" * 5000] * 2)).status_code == 413
    chunked = iter([b'{"blob": "', BLOB.encode(), b'"}'])
    assert world.c.post(url + "/messages", content=chunked, headers={"content-type": "application/json"}).status_code == 202


def test_expires_after_24_hours(world):
    url, auth = new(world)
    world.c.post(url + "/messages", json={"blob": BLOB})
    world.t += 86_400
    assert world.c.get(url + "/messages", headers=auth).json() == {"messages": []}
    world.app.state.store.purge(world.t - 86_400, 0, 0)
    assert sqlite3.connect(world.path).execute("SELECT count(*) FROM message").fetchone() == (0,)
    assert Config(retention_seconds=60).retention_seconds == 60


def test_retention_cannot_exceed_24_hours(monkeypatch):
    monkeypatch.setenv("RELAY_RETENTION_SECONDS", "9999999")
    assert Config().retention_seconds == 86_400


def test_idle_mailboxes_are_removed(world):
    url, auth = new(world)
    world.app.state.store.purge(0, 0, world.t)
    assert world.c.get(url + "/messages", headers=auth).status_code == 401


def test_queue_and_rate_limits(world):
    url, auth = new(world)
    codes = [world.c.post(url + "/messages", json={"blob": BLOB}).status_code for _ in range(6)]
    assert codes == [202] * 5 + [429]
    codes = [world.c.post("/v1/mailboxes").status_code for _ in range(25)]
    assert codes.count(429) == 6


def test_rate_limiter_refills():
    t = [0.0]
    r = RateLimiter(2, 60, lambda: t[0])
    assert [r.allow("a") for _ in range(3)] == [True, True, False]
    assert r.allow("b")
    t[0] = 30
    assert r.allow("a")
    assert not r.allow("a")


def wait_for(fn):
    for _ in range(100):
        if fn():
            return True
        time.sleep(0.02)
    return False


def test_push_wakes_without_content(world):
    url, auth = new(world)
    assert world.c.put(url + "/push", headers=auth, json={"platform": "fcm", "token": "tok:12345"}).status_code == 204
    for _ in range(5):
        world.c.post(url + "/messages", json={"blob": BLOB})
    assert wait_for(lambda: len(world.push.sent) == 3)
    time.sleep(0.05)
    assert world.push.sent == ["tok:12345"] * 3  # capped, but all five messages are stored
    assert len(world.c.get(url + "/messages", headers=auth).json()["messages"]) == 5


def test_dead_push_tokens_are_forgotten(world):
    url, auth = new(world)
    world.c.put(url + "/push", headers=auth, json={"platform": "fcm", "token": "tok:12345"})
    world.push.error = RuntimeError("x")
    world.c.post(url + "/messages", json={"blob": BLOB})
    assert wait_for(lambda: len(world.push.sent) == 1)
    world.push.error = Unregistered()
    world.c.post(url + "/messages", json={"blob": BLOB})
    db = sqlite3.connect(world.path)
    assert wait_for(lambda: db.execute("SELECT push_token FROM mailbox").fetchone() == (None,))
    assert world.c.put(url + "/push", headers=auth, json={"platform": "fcm", "token": "bad token/.."}).status_code == 422
    assert world.c.delete(url + "/push", headers=auth).status_code == 204


def test_long_poll(world):
    url, auth = new(world)
    threading.Timer(0.3, lambda: world.c.post(url + "/messages", json={"blob": BLOB})).start()
    start = time.monotonic()
    assert len(world.c.get(url + "/messages?wait=10", headers=auth).json()["messages"]) == 1
    assert time.monotonic() - start < 5
    assert world.c.get(url + "/messages?wait=26", headers=auth).status_code == 422


def test_database_holds_no_addresses_or_tokens(world):
    url, auth = new(world)
    raw = b"".join(bytes(v) for row in sqlite3.connect(world.path).execute("SELECT address, token FROM mailbox") for v in row)
    assert url.rsplit("/", 1)[1] not in b64u(raw)
    assert auth["authorization"][7:] not in b64u(raw)


def test_delete_health_cors(world):
    url, auth = new(world)
    world.c.post(url + "/messages", json={"blob": BLOB})
    assert world.c.delete(url, headers=auth).status_code == 204
    assert sqlite3.connect(world.path).execute("SELECT count(*) FROM message").fetchone() == (0,)
    assert world.c.get("/healthz").json() == {"status": "ok"}
    assert world.c.options(url).status_code == 204


def push_config(tmp_path):
    pem = ec.generate_private_key(ec.SECP256R1()).private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption())
    (tmp_path / "k.p8").write_bytes(pem)
    (tmp_path / "sa.json").write_text(json.dumps({"project_id": "demo"}))
    return Config(apns_key_file=str(tmp_path / "k.p8"), apns_key_id="KID", apns_team_id="TEAM", apns_topic="org.x",
                  fcm_service_account_file=str(tmp_path / "sa.json"))  # fmt: skip


class Cred:
    valid, token = False, None

    def refresh(self, _):
        self.valid, self.token = True, "access"


@pytest.mark.parametrize(("status", "text", "error"), [(200, "", None), (410, "", Unregistered), (500, "", httpx.HTTPStatusError)])
def test_provider_requests(tmp_path, status, text, error):
    import asyncio

    seen = []

    def handler(req):
        seen.append(req)
        return httpx.Response(404 if status == 410 and "fcm" in req.url.host else status, text=text)

    cfg = push_config(tmp_path)

    async def run(make):
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            await make(c).send("devicetoken")

    for make in (lambda c: Apns(cfg, True, c), lambda c: Fcm(cfg, c, Cred())):
        if error:
            with pytest.raises(error):
                asyncio.run(run(make))
        else:
            asyncio.run(run(make))
    apns, fcm = seen
    assert str(apns.url) == "https://api.sandbox.push.apple.com/3/device/devicetoken"
    assert apns.headers["apns-topic"] == "org.x"
    assert apns.headers["apns-push-type"] == "alert"
    assert str(fcm.url) == "https://fcm.googleapis.com/v1/projects/demo/messages:send"
    assert fcm.headers["authorization"] == "Bearer access"
    assert json.loads(fcm.content)["message"]["android"]["priority"] == "HIGH"


def test_providers_are_optional(tmp_path):
    assert providers(Config()) == {}
    cfg = push_config(tmp_path)
    assert set(providers(Config(apns_key_file=cfg.apns_key_file))) == {"apns", "apns_sandbox"}
