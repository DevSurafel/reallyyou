from __future__ import annotations

from .crypto import aead_open, aead_seal, check_identity_key, label, seal_open, seal_to
from .encoding import Obj, check_shape, eq, fail, is_bytes, is_obj, is_time, jcs, parse_canonical
from .pairing import message_key
from .request import parse_answer, parse_request


def seal_link_message(secret: str, link_id: str, sender: str, m: Obj, nonce: bytes | None = None) -> bytes:
    return aead_seal(message_key(secret, sender), label("message") + link_id, jcs(m), nonce)


def open_link_message(secret: str, link_id: str, sender: str, blob: bytes) -> Obj:
    o = parse_canonical(aead_open(message_key(secret, sender), label("message") + link_id, blob))
    t = o.get("t")
    if t == "check_request":
        check_shape(o, {"t": eq(t), "request": is_obj})
        parse_request(o["request"])
    elif t == "check_answer":
        check_shape(o, {"t": eq(t), "answer": is_obj, "sig": is_bytes(64)})
        parse_answer(o["answer"])
    elif t == "impersonation_report":
        check_shape(o, {"t": eq(t), "request_hash": is_bytes(32), "at": is_time})
    else:
        fail("bad_message", "unknown message type")
    return o


def seal_message(pk: str, m: Obj) -> bytes:
    return seal_to(pk, jcs(m))


def open_sealed(kp: dict[str, str], blob: bytes) -> Obj:
    o = parse_canonical(seal_open(kp, blob))
    t = o.get("t")
    if t in ("pair_accept", "pair_confirm"):
        check_shape(o, {"t": eq(t), "body": is_obj, "sig": is_bytes(64)})
    elif t == "key_change":
        check_shape(o, {"t": eq(t), "link_id": is_bytes(16), "new_ik": is_obj})
        check_identity_key(o["new_ik"])
    else:
        fail("bad_message", "unknown message type")
    return o
