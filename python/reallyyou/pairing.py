from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any

from .crypto import Signer, box_keypair, check_identity_key, fingerprint, hkdf, label, tagged_hash, verify_signature, x25519
from .encoding import (
    Obj,
    b64u,
    check_shape,
    eq,
    fail,
    is_bytes,
    is_obj,
    is_relay_url,
    is_time,
    jcs,
    one_of,
    parse_canonical,
    unb64u,
)

OFFER_TTL = {"in_person": 600, "remote": 86_400}
_URI = "reallyyou://pair?o="


@dataclass(frozen=True)
class PairResult:
    secret: str
    link_id: str
    safety_code: str
    peer_key: Obj
    peer_ek: str
    peer_relay: str
    peer_mailbox: str
    mode: str


def commitment(na: str) -> str:
    return tagged_hash("pair-commit", na)


def offer_hash(o: Obj) -> str:
    return tagged_hash("pair-offer", jcs(o))


def accept_hash(a: Obj) -> str:
    return tagged_hash("pair-accept", jcs(a))


def create_offer(mode: str, ik: Obj, relay: str, mailbox: str, now: int) -> Obj:
    """Returns {"offer", "na", "ek"}; only "offer" leaves this device."""
    ek, na = box_keypair(), b64u(os.urandom(32))
    offer = {"v": 1, "t": "pair_offer", "mode": mode, "ik": ik, "ek": ek["pk"], "relay": relay, "mailbox": mailbox,
             "commit": commitment(na), "ps": b64u(os.urandom(32)), "expires_at": now + OFFER_TTL[mode]}  # fmt: skip
    _check_offer(offer)
    return {"offer": offer, "na": na, "ek": ek}


def _check_offer(o: Any) -> None:
    check_shape(o, {
        "v": eq(1), "t": eq("pair_offer"), "mode": one_of("in_person", "remote"), "ik": is_obj, "ek": is_bytes(32),
        "relay": is_relay_url, "mailbox": is_bytes(32), "commit": is_bytes(32), "ps": is_bytes(32), "expires_at": is_time,
    }, what="pairing offer")  # fmt: skip
    check_identity_key(o["ik"])


def offer_to_uri(o: Obj) -> str:
    return _URI + b64u(jcs(o).encode())


def offer_from_uri(uri: str, now: int) -> Obj:
    s = uri.strip()
    if not s.startswith(_URI) or len(s) > 2000:
        fail("bad_message", "not a ReallyYou pairing code")
    o = parse_canonical(unb64u(s[len(_URI) :]))
    _check_offer(o)
    if now >= o["expires_at"]:
        fail("expired", "pairing code expired")
    return o


def accept_offer(offer: Obj, signer: Signer, relay: str, mailbox: str, now: int) -> tuple[Obj, Obj]:
    """Returns (private state, message for the offerer)."""
    _check_offer(offer)
    if now >= offer["expires_at"]:
        fail("expired", "pairing code expired")
    if fingerprint(offer["ik"]) == fingerprint(signer.public_key):
        fail("bad_key", "cannot pair a device with itself")
    ek = box_keypair()
    body = {"v": 1, "t": "pair_accept", "offer_hash": offer_hash(offer), "ik": signer.public_key, "ek": ek["pk"],
            "relay": relay, "mailbox": mailbox, "nb": b64u(os.urandom(32))}  # fmt: skip
    return {"offer": offer, "accept": body, "ek": ek}, {"body": body, "sig": signer.sign(label("pair-accept") + jcs(body))}


def confirm_accept(state: Obj, msg: Obj, signer: Signer, now: int) -> tuple[PairResult, Obj]:
    offer, a = state["offer"], msg["body"]
    if now >= offer["expires_at"]:
        fail("expired", "pairing code expired")
    check_shape(a, {
        "v": eq(1), "t": eq("pair_accept"), "offer_hash": is_bytes(32), "ik": is_obj, "ek": is_bytes(32),
        "relay": is_relay_url, "mailbox": is_bytes(32), "nb": is_bytes(32),
    }, what="pairing reply")  # fmt: skip
    check_identity_key(a["ik"])
    if a["offer_hash"] != offer_hash(offer):
        fail("wrong_request", "reply is for another pairing code")
    if not verify_signature(a["ik"], label("pair-accept") + jcs(a), msg["sig"]):
        fail("bad_signature", "invalid pairing signature")
    if fingerprint(a["ik"]) == fingerprint(offer["ik"]):
        fail("bad_key", "cannot pair a device with itself")
    result = _finish(offer, a, state["na"], state["ek"]["sk"], a)
    body = {"v": 1, "t": "pair_confirm", "accept_hash": accept_hash(a), "na": state["na"]}
    return result, {"body": body, "sig": signer.sign(label("pair-confirm") + jcs(body))}


def complete_accept(state: Obj, msg: Obj) -> PairResult:
    c, offer = msg["body"], state["offer"]
    check_shape(c, {"v": eq(1), "t": eq("pair_confirm"), "accept_hash": is_bytes(32), "na": is_bytes(32)}, what="pairing confirmation")
    if c["accept_hash"] != accept_hash(state["accept"]):
        fail("wrong_request", "confirmation is for another pairing")
    if not verify_signature(offer["ik"], label("pair-confirm") + jcs(c), msg["sig"]):
        fail("bad_signature", "invalid pairing signature")
    if commitment(c["na"]) != offer["commit"]:
        fail("commitment_mismatch", "pairing commitment does not match")
    return _finish(offer, state["accept"], c["na"], state["ek"]["sk"], offer)


def _finish(offer: Obj, accept: Obj, na: str, my_sk: str, peer: Obj) -> PairResult:
    transcript = tagged_hash("pair-transcript", jcs({"accept_hash": accept_hash(accept), "na": na, "offer_hash": offer_hash(offer)}))
    secret, link_id, code = derive_link(x25519(my_sk, peer["ek"]), transcript)
    return PairResult(secret, link_id, code, peer["ik"], peer["ek"], peer["relay"], peer["mailbox"], offer["mode"])


def derive_link(shared: bytes, transcript: str) -> tuple[str, str, str]:
    th = unb64u(transcript, 32)
    secret = hkdf(shared, th, label("link-secret"), 32)
    n = f"{int.from_bytes(hkdf(th, b'', label('safety-code'), 8)) % 1_000_000_000:09d}"
    return b64u(secret), b64u(hkdf(secret, b"", label("link-id"), 16)), f"{n[:3]} {n[3:6]} {n[6:]}"


def message_key(secret: str, sender: str) -> bytes:
    return hkdf(unb64u(secret, 32), b"", label("message-key") + sender, 32)
