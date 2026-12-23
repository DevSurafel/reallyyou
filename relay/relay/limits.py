from __future__ import annotations

import time
from collections.abc import Callable, Hashable


class RateLimiter:
    """Token buckets in memory. Client addresses are never written to disk."""

    def __init__(self, amount: int, seconds: int, clock: Callable[[], float] = time.monotonic) -> None:
        self._max, self._rate, self._clock = float(amount), amount / seconds, clock
        self._buckets: dict[Hashable, tuple[float, float]] = {}

    def allow(self, key: Hashable) -> bool:
        now = self._clock()
        if len(self._buckets) > 50_000:
            self._buckets = {k: v for k, v in self._buckets.items() if v[0] + (now - v[1]) * self._rate < self._max}
        tokens, last = self._buckets.get(key, (self._max, now))
        tokens = min(self._max, tokens + (now - last) * self._rate)
        ok = tokens >= 1
        self._buckets[key] = (tokens - 1 if ok else tokens, now)
        return ok
