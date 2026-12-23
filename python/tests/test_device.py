import itertools

import httpx
import pytest

from reallyyou import Device, FileStore, HttpRelay, MemoryStore, ReallyYouError, SoftwareSigner, crypto, envelope, verify_receipt
from reallyyou.encoding import b64u, jcs, parse_canonical, unb64u
from reallyyou.request import build_request, sign_answer

RENT = {"amount": "25000", "currency": "ETB", "payee": "account ending 4471", "reason": "rent"}


class FakeRelay:
    def __init__(self):
        self.boxes, self.ids, self.log = {}, itertools.count(1), []
        self.tamper, self.down = (lambda b: b), False

    def create_mailbox(self, relay):
        box = {"relay": relay, "mailbox": b64u(crypto.os.urandom(32)), "token": "t"}
        self.boxes[box["mailbox"]] = []
        return box

    def send(self, relay, mailbox, blob):
        if self.down:
            raise ReallyYouError("relay", "down")
        self.log.append((mailbox, blob))
        self.inject(mailbox, self.tamper(blob))

    def inject(self, mailbox, blob):
        self.boxes[mailbox].append((str(next(self.ids)), blob))

    def fetch(self, box, wait=0):
        return list(self.boxes[box["mailbox"]])

    def ack(self, box, message_id):
        self.boxes[box["mailbox"]] = [m for m in self.boxes[box["mailbox"]] if m[0] != message_id]


class World:
    def __init__(self):
        self.t, self.relay, self.events = 1_766_480_000, FakeRelay(), []
        self.store = MemoryStore()
        self.a = self.device("ed25519", self.store)
        self.b_signer = SoftwareSigner.generate("p256")
        self.b = self.device(signer=self.b_signer)

    def device(self, alg="ed25519", store=None, signer=None):
        return Device(signer or SoftwareSigner.generate(alg), "https://r.test", store, self.relay, lambda: self.t, self.events.append)

    def pair(self, a=None, b=None, confirm=True):
        a, b = a or self.a, b or self.b
        b.accept_offer(a.create_offer("in_person", "Bob"), "Alice")
        a.poll()
        b.poll()
        x, y = a.links[-1], b.links[-1]
        assert (x["id"], x["safety_code"]) == (y["id"], y["safety_code"])
        if confirm:
            a.confirm_safety_code(x["id"], True)
            b.confirm_safety_code(x["id"], True)
        return x["id"]

    def inject_to_a(self, link, message):
        secret = self.a._s["links"][0]["secret"]
        self.relay.inject(self.a._s["box"]["mailbox"], envelope.seal_link_message(secret, link, self.b.fingerprint, message))
        self.a.poll()


@pytest.fixture
def w():
    return World()


def ask(w, link):
    return w.a.check(link, "money_transfer", RENT, "phone_call")


@pytest.mark.parametrize(("answer", "status"), [("yes", "confirmed"), ("no", "denied")])
def test_check(w, answer, status):
    link = w.pair()
    h = ask(w, link)
    w.b.poll()
    assert w.b.incoming[0]["request"]["fields"] == RENT
    w.b.answer(h, answer)
    w.a.poll()
    assert w.a.get_check(h)["status"] == status
    assert verify_receipt(w.a.receipts[0]) == answer
    with pytest.raises(ReallyYouError, match="already answered"):
        w.b.answer(h, "yes")


def test_silence_and_late_answers_are_never_yes(w):
    link = w.pair()
    h = ask(w, link)
    w.b.poll()
    w.b.answer(h, "yes")
    w.t += 600
    w.a.poll()
    assert w.a.get_check(h)["status"] == "no_answer"
    assert w.a.receipts == []


def test_replays(w):
    link = w.pair()
    h = ask(w, link)
    w.relay.inject(*w.relay.log[-1])
    w.b.poll()
    assert len(w.b.incoming) == 1
    w.b.answer(h, "yes")
    old = w.relay.log[-1]
    w.a.poll()
    h2 = ask(w, link)
    w.relay.inject(*old)
    w.a.poll()
    assert w.a.get_check(h2)["status"] == "waiting"


def test_tampering_is_dropped(w):
    link = w.pair()
    for pos in (0, 24, 1000, 2087):
        w.relay.tamper = lambda b, p=pos: b[:p] + bytes([b[p] ^ 1]) + b[p + 1 :]
        ask(w, link)
        assert w.b.poll() == 0
    assert w.b.incoming == []


def test_forged_answers(w):
    link = w.pair()
    h = ask(w, link)
    r = w.a.get_check(h)["request"]
    good = sign_answer(r, "no", w.b_signer, w.t)
    w.inject_to_a(link, {"t": "check_answer", "answer": {**good["answer"], "answer": "yes"}, "sig": good["sig"]})
    thief = SoftwareSigner.generate("p256")
    yes = {**good["answer"], "answer": "yes"}
    w.inject_to_a(link, {"t": "check_answer", "answer": yes, "sig": thief.sign("reallyyou/v1/answer\n" + jcs(yes))})
    w.inject_to_a(link, {"t": "nonsense"})
    assert w.a.get_check(h)["status"] == "waiting"


def test_wrong_link_and_expired_requests(w):
    link = w.pair()
    ask(w, link)
    w.t += 600
    w.b.poll()
    assert w.b.incoming == []
    r = build_request("presence", {}, "other", w.b.fingerprint, w.b.fingerprint, w.t)
    w.inject_to_a(link, {"t": "check_request", "request": r})
    assert w.a.incoming == []


def test_rate_limit_and_report(w):
    link = w.pair()
    hashes = [ask(w, link) for _ in range(7)]
    w.b.poll()
    assert len(w.b.incoming) == 5
    w.b.report_impersonation(hashes[0])
    w.a.poll()
    assert w.events[-1]["type"] == "impersonation_report"


def test_unconfirmed_and_mismatched_links(w):
    link = w.pair(confirm=False)
    with pytest.raises(ReallyYouError) as e:
        ask(w, link)
    assert e.value.code == "link_not_verified"
    w.a.confirm_safety_code(link, False)
    assert w.a.links == []


def test_key_change(w):
    link = w.pair()
    note = {"t": "key_change", "link_id": link, "new_ik": SoftwareSigner.generate().public_key}
    w.relay.inject(w.a._s["box"]["mailbox"], envelope.seal_message(w.a._s["links"][0]["ek"]["pk"], note))
    w.a.poll()
    assert w.a.links[0]["status"] == "key_changed"
    with pytest.raises(ReallyYouError):
        ask(w, link)
    new = w.pair(b=w.device())
    assert [x["id"] for x in w.a.links] == [new]


def test_words(w):
    link = w.pair()
    spoken = ", ".join(w.b.my_words(link)).upper()
    assert w.a.check_their_words(link, spoken)
    assert not w.a.check_their_words(link, " ".join(w.a.my_words(link)))
    w.t += 200
    assert not w.a.check_their_words(link, spoken)


def test_relay_failures(w):
    w.b.accept_offer(w.a.create_offer("remote", "Bob"), "Alice")
    w.relay.down = True
    with pytest.raises(ReallyYouError):
        w.a.poll()
    w.relay.down = False
    w.a.poll()
    w.b.poll()
    link = w.b.links[0]["id"]
    w.a.confirm_safety_code(link, True)
    w.relay.down = True
    with pytest.raises(ReallyYouError):
        ask(w, link)
    assert w.a._s["outgoing"][0]["status"] == "send_failed"
    w.a.remove_link(link)
    assert w.a.links == []


def test_restart(w):
    link = w.pair()
    again = Device(w.a._signer, "https://r.test", w.store, w.relay, lambda: w.t)
    assert again.links[0]["id"] == link
    with pytest.raises(ReallyYouError) as e:
        Device(SoftwareSigner.generate(), "https://r.test", w.store, w.relay)
    assert e.value.code == "bad_key"


def test_file_store_and_key_file(tmp_path):
    s = FileStore(tmp_path / "x" / "state.json")
    assert s.load() is None
    s.save("{}")
    assert s.load() == "{}"
    assert s.path.stat().st_mode & 0o777 == 0o600
    k = tmp_path / "k" / "id.key"
    assert SoftwareSigner.from_file(k).public_key == SoftwareSigner.from_file(k).public_key
    assert k.stat().st_mode & 0o777 == 0o600


def test_strict_encoding():
    for bad in ("A", "AB=", "A+", "AB", 3):
        with pytest.raises(ReallyYouError):
            unb64u(bad)
    for bad in (b'{"b":1,"a":2}', b'{"a":1,"a":1}', b"[1]", b"{", b'{"a":1.0}', b'{"a":null}', b'{"a":true}', b"\xff", b'{"a":NaN}'):
        with pytest.raises(ReallyYouError):
            parse_canonical(bad)
    with pytest.raises(ReallyYouError):
        jcs({"a": "\ud800"})


def test_bad_keys():
    for pk in (bytes(32), bytes([1]) + bytes(31)):
        with pytest.raises(ReallyYouError):
            crypto.check_identity_key({"alg": "ed25519", "pk": b64u(pk)})
    with pytest.raises(ReallyYouError):
        crypto.check_identity_key({"alg": "p256", "pk": b64u(bytes(33))})
    with pytest.raises(ReallyYouError):
        crypto.x25519(crypto.box_keypair()["sk"], b64u(bytes(32)))
    with pytest.raises(ReallyYouError):
        crypto.aead_seal(bytes(32), "", "x" * 2048)


def test_http_relay():
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(f"{req.method} {req.url.path}")
        if req.url.path == "/v1/mailboxes":
            return httpx.Response(201, json={"mailbox": b64u(bytes(32)), "token": b64u(bytes(32))})
        if req.url.path.endswith("/429"):
            return httpx.Response(429)
        if req.url.path.endswith("/500"):
            return httpx.Response(500)
        if req.url.path.endswith("/boom"):
            raise httpx.ConnectError("x")
        if req.method == "GET":
            return httpx.Response(200, json={"messages": [{"id": 1, "blob": "AAAA"}, {"id": 2, "blob": "!"}]})
        return httpx.Response(204)

    r = HttpRelay(httpx.Client(transport=httpx.MockTransport(handler)))
    box = r.create_mailbox("https://r.test/")
    r.send("https://r.test", "m", b"x")
    assert r.fetch(box, 1) == [("1", bytes(3)), ("2", b"")]
    r.ack(box, "1")
    for path, code in (("429", "rate_limited"), ("500", "relay"), ("boom", "relay")):
        with pytest.raises(ReallyYouError) as e:
            r.ack(box, path)
        assert e.value.code == code
    assert seen[1] == "POST /v1/mailboxes/m/messages"
