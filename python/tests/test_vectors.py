import json
from pathlib import Path

import pytest

from reallyyou import crypto, envelope, pairing, request, words
from reallyyou.encoding import jcs, unb64u
from reallyyou.errors import ReallyYouError

DIR = Path(__file__).parents[2] / "spec" / "test-vectors"


def load(name):
    return json.loads((DIR / f"{name}.json").read_text())


KEYS, P = load("keys"), load("pairing")


def signer(name):
    return crypto.SoftwareSigner(KEYS[name]["public"]["alg"], unb64u(KEYS[name]["secret"]))


@pytest.mark.parametrize("name", ["alice", "bob", "carol"])
def test_keys(name):
    assert signer(name).public_key == KEYS[name]["public"]
    assert crypto.fingerprint(KEYS[name]["public"]) == KEYS[name]["fingerprint"]


def test_pairing():
    assert jcs(P["offer"]) == P["offer_jcs"]
    assert pairing.offer_from_uri(P["offer_uri"], P["now"]) == P["offer"]
    assert pairing.offer_to_uri(P["offer"]) == P["offer_uri"]
    assert pairing.offer_hash(P["offer"]) == P["offer_hash"]
    a, confirm = pairing.confirm_accept({"offer": P["offer"], "na": P["na"], "ek": P["alice_ek"]}, P["accept"], signer("alice"), P["now"])
    assert confirm == P["confirm"]
    b = pairing.complete_accept({"offer": P["offer"], "accept": P["accept"]["body"], "ek": P["bob_ek"]}, P["confirm"])
    for r in (a, b):
        assert (r.secret, r.link_id, r.safety_code) == (P["link_secret"], P["link_id"], P["safety_code"])
    assert crypto.b64u(pairing.message_key(P["link_secret"], KEYS["bob"]["fingerprint"])) == P["message_key_bob"]
    assert envelope.open_sealed(P["alice_ek"], unb64u(P["sealed_accept"])) == {"t": "pair_accept", **P["accept"]}
    assert envelope.open_sealed(P["bob_ek"], unb64u(P["sealed_confirm"])) == {"t": "pair_confirm", **P["confirm"]}
    assert envelope.open_sealed(P["bob_ek"], unb64u(P["sealed_key_change"]))["t"] == "key_change"


@pytest.mark.parametrize("c", load("requests")["cases"], ids=lambda c: c["request"]["type"])
def test_requests(c):
    who = "bob" if c["request"]["asked"] == KEYS["bob"]["fingerprint"] else "alice"
    assert jcs(request.parse_request(c["request"])) == c["jcs"]
    assert request.request_hash(c["request"]) == c["hash"]
    s = c["signed_answer"]
    assert request.answer_message(s["answer"]) == c["answer_message"]
    assert request.verify_answer(c["request"], s["answer"], s["sig"], KEYS[who]["public"]) == s["answer"]["answer"]
    assert signer(who).sign(c["answer_message"]) == s["sig"]


def test_envelopes():
    e = load("envelopes")
    for c in e["cases"]:
        fp = KEYS[c["sender"]]["fingerprint"]
        assert envelope.open_link_message(e["link_secret"], e["link_id"], fp, unb64u(c["blob"], e["blob_bytes"])) == c["message"]
        assert envelope.seal_link_message(e["link_secret"], e["link_id"], fp, c["message"], unb64u(c["nonce"])) == unb64u(c["blob"])


def test_words():
    w = load("words")
    for c in w["cases"]:
        assert words.words_at(w["link_secret"], c["speaker"], c["time"], w["step"]) == c["words"]


def test_receipts():
    for r in load("receipts")["cases"]:
        assert request.verify_receipt(r) == "yes"


@pytest.mark.parametrize("c", load("invalid-receipts")["cases"], ids=lambda c: c["name"])
def test_invalid_receipts(c):
    with pytest.raises(ReallyYouError) as e:
        request.verify_receipt(c["receipt"])
    assert e.value.code == c["error"]
