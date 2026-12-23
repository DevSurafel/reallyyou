"""Real devices (reallyyou-py) over a real relay, honest and malicious."""

import sqlite3

import pytest
from fastapi.testclient import TestClient
from reallyyou import Device, HttpRelay, ReallyYouError, SoftwareSigner

from relay.app import create_app
from relay.config import Config

RENT = {"amount": "25000", "currency": "ETB", "payee": "account ending 4471", "reason": "rent-secret"}


@pytest.fixture
def net(tmp_path):
    path = str(tmp_path / "r.db")
    with TestClient(create_app(Config(database=path), {}), base_url="http://relay") as c:
        yield c, path


def pair(c):
    a, b = (Device(SoftwareSigner.generate(alg), "http://relay", relay=HttpRelay(c)) for alg in ("ed25519", "p256"))
    b.accept_offer(a.create_offer("in_person", "Bob"), "Alice")
    a.poll()
    b.poll()
    link = a.links[0]["id"]
    a.confirm_safety_code(link, True)
    b.confirm_safety_code(link, True)
    return a, b, link


def test_check(net):
    c, path = net
    a, b, link = pair(c)
    h = a.check(link, "money_transfer", RENT, "phone_call")
    db = sqlite3.connect(path)
    stored = b"".join(bytes(r[0]) for r in db.execute("SELECT blob FROM message"))
    assert stored
    for word in (b"rent-secret", b"25000", b"4471", b"Bob", b"Alice", link.encode()):
        assert word not in stored
    b.poll()
    b.answer(h, "yes")
    a.poll()
    assert a.get_check(h)["status"] == "confirmed"
    assert db.execute("SELECT count(*) FROM message").fetchone() == (0,)


def test_malicious_relay_cannot_change_or_replay(net):
    c, path = net
    a, b, link = pair(c)
    db = sqlite3.connect(path, isolation_level=None)
    # 1. Flip one bit in the stored request.
    a.check(link, "money_transfer", RENT)
    mid, blob = db.execute("SELECT id, blob FROM message").fetchone()
    db.execute("UPDATE message SET blob=? WHERE id=?", (blob[:500] + bytes([blob[500] ^ 1]) + blob[501:], mid))
    assert b.poll() == 0
    assert b.incoming == []
    # 2. Keep an old "yes" and deliver it for a new request.
    h1 = a.check(link, "money_transfer", RENT)
    b.poll()
    b.answer(h1, "yes")
    box, yes = db.execute("SELECT mailbox, blob FROM message").fetchone()
    a.poll()
    h2 = a.check(link, "money_transfer", RENT)
    db.execute("INSERT INTO message(mailbox, blob, created_at) VALUES (?,?,strftime('%s','now'))", (box, yes))
    a.poll()
    assert a.get_check(h1)["status"] == "confirmed"
    assert a.get_check(h2)["status"] == "waiting"
    # 3. Send Alice's own request back to her.
    request = db.execute("SELECT blob FROM message ORDER BY id DESC").fetchone()[0]
    db.execute("INSERT INTO message(mailbox, blob, created_at) VALUES (?,?,strftime('%s','now'))", (box, request))
    a.poll()
    assert a.incoming == []


def test_relay_loss_is_never_a_yes(net):
    c, path = net
    a, b, link = pair(c)
    h = a.check(link, "presence", {})
    sqlite3.connect(path, isolation_level=None).execute("DELETE FROM message")
    b.poll()
    a.poll()
    assert a.get_check(h)["status"] == "waiting"
    with pytest.raises(ReallyYouError):
        b.answer(h, "yes")
