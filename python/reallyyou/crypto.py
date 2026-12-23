"""Thin wrappers around libsodium (PyNaCl) and pyca/cryptography. No primitive is implemented here."""

from __future__ import annotations

import hashlib
import hmac
import os
from collections.abc import Callable
from pathlib import Path
from typing import Protocol

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature, encode_dss_signature
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from nacl import bindings as na
from nacl.exceptions import CryptoError

from .encoding import Obj, b64u, check_shape, fail, one_of, unb64u
from .errors import ReallyYouError

P256_N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
BLOB_BYTES = 2088
_AEAD_PLAIN = BLOB_BYTES - 24 - 16
_SEAL_PLAIN = BLOB_BYTES - 48
# Encodings of the Ed25519 points of order 1, 2, 4 and 8, plus non-canonical aliases.
_ED_SMALL_ORDER = {
    bytes.fromhex(h)
    for h in (
        "0100000000000000000000000000000000000000000000000000000000000000",
        "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
        "0000000000000000000000000000000000000000000000000000000000000000",
        "0000000000000000000000000000000000000000000000000000000000000080",
        "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
        "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
        "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
        "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
    )
}


def label(name: str) -> str:
    return f"reallyyou/v1/{name}\n"


def tagged_hash(name: str, body: str) -> str:
    return b64u(hashlib.sha256((label(name) + body).encode()).digest())


def hkdf(ikm: bytes, salt: bytes, info: str, length: int) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=length, salt=salt, info=info.encode()).derive(ikm)


def hmac_sha256(key: bytes, msg: bytes) -> bytes:
    return hmac.digest(key, msg, "sha256")


def check_identity_key(k: object) -> None:
    check_shape(k, {"alg": one_of("p256", "ed25519"), "pk": lambda v: isinstance(v, str)}, what="identity key")
    assert isinstance(k, dict)  # noqa: S101 - narrows the type for mypy; check_shape already enforced it
    raw = unb64u(k["pk"], 33 if k["alg"] == "p256" else 32)
    try:
        if k["alg"] == "p256":
            ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw)
        elif raw in _ED_SMALL_ORDER or not na.crypto_core_ed25519_is_valid_point(raw):
            fail("bad_key", "invalid public key")
    except (ValueError, UnsupportedAlgorithm, CryptoError):
        fail("bad_key", "invalid public key")


def fingerprint(k: Obj) -> str:
    return tagged_hash("fingerprint", f"{k['alg']}\n{k['pk']}")


def verify_signature(key: Obj, message: str, sig: object) -> bool:
    try:
        check_identity_key(key)
        s, pk = unb64u(sig, 64), unb64u(key["pk"])
        if key["alg"] == "ed25519":
            Ed25519PublicKey.from_public_bytes(pk).verify(s, message.encode())
            return True
        r_, s_ = int.from_bytes(s[:32]), int.from_bytes(s[32:])
        if not (0 < r_ < P256_N and 0 < s_ <= P256_N // 2):
            return False
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), pk).verify(
            encode_dss_signature(r_, s_), message.encode(), ec.ECDSA(hashes.SHA256())
        )
        return True
    except (ReallyYouError, InvalidSignature, ValueError):
        return False


class Signer(Protocol):
    @property
    def public_key(self) -> Obj: ...
    def sign(self, message: str) -> str: ...


class SoftwareSigner:
    """Key held in memory: for servers, bots and tests."""

    def __init__(self, alg: str, secret: bytes) -> None:
        self.alg = alg
        self._secret = secret
        if alg == "p256":
            self._ec = ec.derive_private_key(int.from_bytes(secret), ec.SECP256R1())
            pk = self._ec.public_key().public_bytes(Encoding.X962, PublicFormat.CompressedPoint)
        else:
            self._ed = Ed25519PrivateKey.from_private_bytes(secret)
            pk = self._ed.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
        self._pub: Obj = {"alg": alg, "pk": b64u(pk)}

    @property
    def public_key(self) -> Obj:
        return dict(self._pub)

    @classmethod
    def generate(cls, alg: str = "ed25519") -> SoftwareSigner:
        while True:
            secret = os.urandom(32)
            if alg == "ed25519" or 0 < int.from_bytes(secret) < P256_N:
                return cls(alg, secret)

    @classmethod
    def from_file(cls, path: str | Path) -> SoftwareSigner:
        """Loads an Ed25519 key, creating it (mode 0600) on first use."""
        p = Path(path)
        if not p.exists():
            p.parent.mkdir(parents=True, exist_ok=True)
            fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w") as f:
                f.write(b64u(os.urandom(32)))
        return cls("ed25519", unb64u(p.read_text().strip(), 32))

    def sign(self, message: str) -> str:
        if self.alg == "ed25519":
            return b64u(self._ed.sign(message.encode()))
        r, s = decode_dss_signature(self._ec.sign(message.encode(), ec.ECDSA(hashes.SHA256(), deterministic_signing=True)))
        s = min(s, P256_N - s)
        return b64u(r.to_bytes(32) + s.to_bytes(32))


def box_keypair(secret: bytes | None = None) -> dict[str, str]:
    sk = secret or os.urandom(32)
    return {"pk": b64u(na.crypto_scalarmult_base(sk)), "sk": b64u(sk)}


def x25519(sk: str, pk: str) -> bytes:
    try:
        out = na.crypto_scalarmult(unb64u(sk, 32), unb64u(pk, 32))
    except (CryptoError, RuntimeError):
        fail("bad_key", "invalid X25519 public key")
    if out == bytes(32):
        fail("bad_key", "invalid X25519 public key")
    return bytes(out)


def _pad(text: str, size: int) -> bytes:
    b = text.encode()
    if len(b) >= size:
        fail("too_large", "message too large")
    return bytes(na.sodium_pad(b, size))


def _open(fn: Callable[[], bytes], size: int) -> bytes:
    try:
        return bytes(na.sodium_unpad(fn(), size))
    except (CryptoError, ValueError, TypeError):
        fail("decrypt_failed", "decryption failed")


def aead_seal(key: bytes, aad: str, text: str, nonce: bytes | None = None) -> bytes:
    n = nonce or os.urandom(24)
    return n + bytes(na.crypto_aead_xchacha20poly1305_ietf_encrypt(_pad(text, _AEAD_PLAIN), aad.encode(), n, key))


def aead_open(key: bytes, aad: str, blob: bytes) -> bytes:
    if len(blob) != BLOB_BYTES:
        fail("decrypt_failed", "wrong blob size")
    return _open(lambda: na.crypto_aead_xchacha20poly1305_ietf_decrypt(blob[24:], aad.encode(), blob[:24], key), _AEAD_PLAIN)


def seal_to(pk: str, text: str) -> bytes:
    return bytes(na.crypto_box_seal(_pad(text, _SEAL_PLAIN), unb64u(pk, 32)))


def seal_open(kp: dict[str, str], blob: bytes) -> bytes:
    if len(blob) != BLOB_BYTES:
        fail("decrypt_failed", "wrong blob size")
    return _open(lambda: na.crypto_box_seal_open(blob, unb64u(kp["pk"], 32), unb64u(kp["sk"], 32)), _SEAL_PLAIN)
