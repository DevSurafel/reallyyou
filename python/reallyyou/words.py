from __future__ import annotations

import hmac
import re

from mnemonic import Mnemonic

from .crypto import hkdf, hmac_sha256, label
from .encoding import unb64u

WORD_STEP = 60
_WORDS = Mnemonic("english").wordlist


def words_at(secret: str, speaker: str, now: int, step: int = WORD_STEP) -> list[str]:
    key = hkdf(unb64u(secret, 32), b"", label("words-key") + speaker, 32)
    bits = int.from_bytes(hmac_sha256(key, (now // step).to_bytes(8))[:5])
    return [_WORDS[bits >> shift & 2047] for shift in (29, 18, 7)]


def check_words(secret: str, speaker: str, spoken: str, now: int, step: int = WORD_STEP) -> bool:
    said = " ".join(w for w in re.split(r"[\s,]+", spoken.lower()) if w)
    return any(hmac.compare_digest(" ".join(words_at(secret, speaker, now + d * step, step)).encode(), said.encode()) for d in (-1, 0, 1))
