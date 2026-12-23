from __future__ import annotations

import base64
import json
import re
from collections.abc import Callable
from typing import Any, NoReturn

import rfc8785

from .errors import ReallyYouError

Obj = dict[str, Any]
Check = Callable[[Any], bool]
MAX_SAFE = 2**53 - 1


def fail(code: str, message: str) -> NoReturn:
    raise ReallyYouError(code, message)


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s: Any, length: int | None = None) -> bytes:
    """Strict decoder: rejects padding, other alphabets and non-canonical trailing bits."""
    if not isinstance(s, str) or not re.fullmatch(r"[A-Za-z0-9_-]*", s) or len(s) % 4 == 1:
        fail("bad_encoding", "invalid base64url")
    out = base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    if b64u(out) != s:
        fail("bad_encoding", "non-canonical base64url")
    if length is not None and len(out) != length:
        fail("bad_encoding", f"expected {length} bytes")
    return out


def _safe(v: Any) -> None:
    if isinstance(v, str):
        try:
            v.encode()
        except UnicodeEncodeError:
            fail("bad_encoding", "lone surrogate")
    elif isinstance(v, bool) or not isinstance(v, (int, dict)):
        fail("bad_encoding", "unsupported JSON type")
    elif isinstance(v, int):
        if abs(v) > MAX_SAFE:
            fail("bad_encoding", "only safe integers are allowed")
    else:
        for k, x in v.items():
            _safe(k)
            _safe(x)


def jcs(v: Any) -> str:
    """RFC 8785 JSON Canonicalization Scheme."""
    _safe(v)
    return rfc8785.dumps(v).decode()


def _reject_float(_: str) -> NoReturn:
    fail("bad_encoding", "only safe integers are allowed")


def parse_canonical(b: bytes) -> Obj:
    try:
        text = b.decode()
        v = json.loads(text, parse_float=_reject_float, parse_constant=_reject_float)
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError):
        fail("bad_message", "invalid JSON")
    if not isinstance(v, dict):
        fail("bad_message", "expected a JSON object")
    if jcs(v) != text:
        fail("bad_message", "JSON is not canonical")
    return v


def check_shape(o: Any, required: dict[str, Check], optional: dict[str, Check] | None = None, what: str = "message") -> None:
    if not isinstance(o, dict):
        fail("bad_message", f"{what}: expected an object")
    for k in required:
        if k not in o:
            fail("bad_message", f"{what}: missing {k}")
    checks = {**(optional or {}), **required}
    for k, v in o.items():
        if k not in checks:
            fail("bad_message", f"{what}: unknown field {k}")
        if not checks[k](v):
            fail("bad_field", f"{what}: invalid {k}")


def eq(x: Any) -> Check:
    return lambda v: type(v) is type(x) and v == x


def one_of(*xs: str) -> Check:
    return lambda v: isinstance(v, str) and v in xs


def is_bytes(n: int) -> Check:
    def check(v: Any) -> bool:
        try:
            return len(unb64u(v, n)) == n
        except ReallyYouError:
            return False

    return check


def is_time(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= MAX_SAFE


def is_obj(v: Any) -> bool:
    return isinstance(v, dict)


def is_relay_url(v: Any) -> bool:
    return isinstance(v, str) and len(v) <= 200 and bool(
        re.fullmatch(r"https?://[A-Za-z0-9.\-:\[\]]+(/[A-Za-z0-9._~\-/]*)?", v)
    )
