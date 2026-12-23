from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Any

import yaml


class PolicyError(ValueError):
    pass


@dataclass(frozen=True)
class Rule:
    name: str
    type: str
    approvers: tuple[str, ...]
    approvals: int
    currency: str | None = None
    above: Decimal = Decimal(0)


@dataclass(frozen=True)
class Policy:
    admins: frozenset[str] = frozenset()
    members: Mapping[str, str] = field(default_factory=dict)
    slack_channel: str | None = None
    telegram_chat: str | None = None
    expires: int = 600
    rules: tuple[Rule, ...] = ()
    other_currencies: Rule | None = None

    def matching(self, type_: str, fields: Mapping[str, str]) -> list[Rule]:
        """Every rule that applies. All of them must be satisfied."""
        rules = [r for r in self.rules if r.type == type_]
        if type_ != "money_transfer":
            return rules
        same = [r for r in rules if r.currency == fields["currency"]]
        if not same and rules:
            return [self.other_currencies] if self.other_currencies else []
        return [r for r in same if Decimal(fields["amount"]) > r.above]


def _rule(d: Any, where: str, type_: str | None = None) -> Rule:
    if not isinstance(d, dict):
        raise PolicyError(f"{where}: expected a mapping")
    known = {"name", "type", "currency", "above", "approvers", "approvals"}
    if extra := set(d) - known:
        raise PolicyError(f"{where}: unknown keys {sorted(extra)}")
    kind = type_ or d.get("type")
    if kind not in ("money_transfer", "bank_detail_change", "access_change"):
        raise PolicyError(f"{where}: type must be money_transfer, bank_detail_change or access_change")
    approvers = tuple(str(a).lower() for a in d.get("approvers") or ())
    count = d.get("approvals", 1)
    if not isinstance(count, int) or isinstance(count, bool) or not 1 <= count <= len(set(approvers)):
        raise PolicyError(f"{where}: approvals must be between 1 and the number of approvers")
    if kind == "money_transfer" and type_ is None and not d.get("currency"):
        raise PolicyError(f"{where}: payment rules need a currency")
    return Rule(str(d.get("name", where)), kind, tuple(dict.fromkeys(approvers)), count, d.get("currency"), Decimal(str(d.get("above", 0))))


def parse(text: str) -> Policy:
    d = yaml.safe_load(text)
    d = {} if d is None else d
    if not isinstance(d, dict):
        raise PolicyError("the policy file must be a mapping")
    if extra := set(d) - {"admins", "members", "log", "expires_minutes", "rules", "other_currencies"}:
        raise PolicyError(f"unknown keys {sorted(extra)}")
    rules = tuple(_rule(r, f"rule {i + 1}") for i, r in enumerate(d.get("rules") or ()))
    other = _rule({"name": "Other currencies", **d["other_currencies"]}, "other_currencies", "money_transfer") if d.get("other_currencies") else None
    if any(r.type == "money_transfer" for r in rules) and other is None:
        raise PolicyError("other_currencies is required when there are payment rules, so that no currency goes unchecked")
    minutes = d.get("expires_minutes", 10)
    if not isinstance(minutes, int) or not 1 <= minutes <= 25:
        raise PolicyError("expires_minutes must be between 1 and 25")
    log = d.get("log") or {}
    return Policy(
        frozenset(str(a) for a in d.get("admins") or ()), {str(k): str(v) for k, v in (d.get("members") or {}).items()},
        log.get("slack_channel"), str(log["telegram_chat"]) if log.get("telegram_chat") else None, minutes * 60, rules, other,
    )  # fmt: skip


def load(path: str | Path) -> Policy:
    return parse(Path(path).read_text())
