from __future__ import annotations

import os
import re
from typing import Any

from .crypto import Signer, check_identity_key, fingerprint, label, tagged_hash, verify_signature
from .encoding import Check, Obj, b64u, check_shape, eq, fail, is_bytes, is_obj, is_time, jcs, one_of

REQUEST_TYPES = ("money_transfer", "share_code", "access_change", "bank_detail_change", "presence", "other")
CHANNELS = ("phone_call", "video_call", "whatsapp", "telegram", "sms", "email", "slack", "in_person", "web", "other")
DEFAULT_TTL = 600
MAX_TTL = 3600
CLOCK_SKEW = 120

_UNSAFE = re.compile("[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]")
# The characters JavaScript's String.prototype.trim removes.
_SPACE = " \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


def _text(limit: int) -> Check:
    def check(v: Any) -> bool:
        if not isinstance(v, str) or not v or v.strip(_SPACE) != v or _UNSAFE.search(v):
            return False
        try:
            return len(v.encode()) <= limit
        except UnicodeEncodeError:
            return False

    return check


def _re(pattern: str) -> Check:
    return lambda v: isinstance(v, str) and re.fullmatch(pattern, v) is not None


_FIELDS: dict[str, Check] = {
    "amount": lambda v: _re(r"(0|[1-9][0-9]{0,14})(\.[0-9]{1,8})?")(v) and re.search("[1-9]", v) is not None,
    "currency": _re(r"[A-Z]{3,5}"),
    "payee": _text(200), "target": _text(200), "new_details": _text(200),
    "detail": _text(300), "reason": _text(300), "requested_by": _text(100),
}  # fmt: skip
_REQUIRED: dict[str, tuple[str, ...]] = {
    "money_transfer": ("amount", "currency", "payee"),
    "share_code": (), "access_change": ("target",), "bank_detail_change": ("payee", "new_details"), "presence": (), "other": ("detail",),
}  # fmt: skip


def check_fields(type_: str, fields: Any) -> None:
    if type_ not in _REQUIRED:
        fail("bad_field", "unknown request type")
    check_shape(fields, {k: _FIELDS[k] for k in _REQUIRED[type_]}, {k: _FIELDS[k] for k in ("reason", "requested_by")}, "request fields")


def parse_request(o: Any) -> Obj:
    check_shape(o, {
        "v": eq(1), "t": eq("request"), "type": one_of(*REQUEST_TYPES), "fields": is_obj, "channel": one_of(*CHANNELS),
        "asker": is_bytes(32), "asked": is_bytes(32), "nonce": is_bytes(32), "created_at": is_time, "expires_at": is_time,
    }, what="request")  # fmt: skip
    r: Obj = o
    check_fields(r["type"], r["fields"])
    if not 1 <= r["expires_at"] - r["created_at"] <= MAX_TTL:
        fail("bad_field", "invalid lifetime")
    return r


def build_request(type_: str, fields: dict[str, str], channel: str, asker: str, asked: str, now: int, ttl: int = DEFAULT_TTL) -> Obj:
    return parse_request({
        "v": 1, "t": "request", "type": type_, "fields": fields, "channel": channel, "asker": asker, "asked": asked,
        "nonce": b64u(os.urandom(32)), "created_at": now, "expires_at": now + ttl,
    })  # fmt: skip


def request_hash(r: Obj) -> str:
    return tagged_hash("request", jcs(r))


def answer_message(a: Obj) -> str:
    return label("answer") + jcs(a)


def check_fresh(r: Obj, now: int) -> None:
    if now >= r["expires_at"]:
        fail("expired", "request expired")
    if r["created_at"] > now + CLOCK_SKEW:
        fail("not_yet_valid", "request is from the future")


def sign_answer(r: Obj, answer: str, signer: Signer, now: int) -> Obj:
    if fingerprint(signer.public_key) != r["asked"]:
        fail("wrong_link", "request is for another device")
    check_fresh(r, now)
    a = parse_answer({"v": 1, "t": "answer", "request_hash": request_hash(r), "answer": answer,
                      "asker": r["asker"], "asked": r["asked"], "answered_at": now})  # fmt: skip
    return {"answer": a, "sig": signer.sign(answer_message(a))}


def parse_answer(o: Any) -> Obj:
    check_shape(o, {
        "v": eq(1), "t": eq("answer"), "request_hash": is_bytes(32), "answer": one_of("yes", "no"),
        "asker": is_bytes(32), "asked": is_bytes(32), "answered_at": is_time,
    }, what="answer")  # fmt: skip
    a: Obj = o
    return a


def verify_answer(r: Obj, answer: Any, sig: Any, key: Obj) -> str:
    """Returns "yes" or "no" only if `key` signed this answer to exactly this request."""
    parse_request(r)
    check_identity_key(key)
    a = parse_answer(answer)
    if fingerprint(key) != r["asked"]:
        fail("bad_key", "not the paired device's key")
    if a["request_hash"] != request_hash(r):
        fail("wrong_request", "answer is for another request")
    if (a["asker"], a["asked"]) != (r["asker"], r["asked"]):
        fail("wrong_link", "answer is for another link")
    if not verify_signature(key, answer_message(a), sig):
        fail("bad_signature", "invalid signature")
    return str(a["answer"])


def build_receipt(r: Obj, answer: Obj, sig: str, key: Obj, received_at: int) -> Obj:
    verify_answer(r, answer, sig, key)
    return {"v": 1, "t": "receipt", "request": r, "answer": answer, "sig": sig, "asked_key": key, "received_at": received_at}


def verify_receipt(o: Any) -> str:
    """Checks a receipt with no other data. It proves the key signed, not who holds the key."""
    check_shape(o, {
        "v": eq(1), "t": eq("receipt"), "request": is_obj, "answer": is_obj, "sig": is_bytes(64), "asked_key": is_obj, "received_at": is_time,
    }, what="receipt")  # fmt: skip
    parse_request(o["request"])
    parse_answer(o["answer"])
    check_identity_key(o["asked_key"])
    if o["received_at"] >= o["request"]["expires_at"]:
        fail("expired", "answer arrived after the request expired")
    return verify_answer(o["request"], o["answer"], o["sig"], o["asked_key"])
