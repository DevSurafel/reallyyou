"""One small command language, shared by Slack and Telegram."""

from __future__ import annotations

import re
import shlex
from dataclasses import dataclass, field

HELP = """Commands:
check PERSON "what they should approve"
pay AMOUNT CURRENCY to "PAYEE" for "REASON"   (the policy decides who must approve)
bank-change "PAYEE" to "NEW DETAILS" for "REASON"
people
Admins: pair PERSON NAME, confirm NAME CODE, unpair NAME"""


class CommandError(ValueError):
    pass


@dataclass(frozen=True)
class Command:
    name: str
    person: str = ""
    alias: str = ""
    code: str = ""
    type: str = ""
    fields: dict[str, str] = field(default_factory=dict)


def _words(text: str) -> list[str]:
    # Phones and Slack turn straight quotes into curly ones.
    lex = shlex.shlex(re.sub("[“”„]", '"', text), posix=True, punctuation_chars=False)
    lex.whitespace_split, lex.commenters, lex.quotes, lex.escape = True, "", '"', ""
    try:
        return list(lex)
    except ValueError as e:
        raise CommandError('A quote is not closed. Put longer text in "double quotes".') from e


def person(token: str) -> str:
    """<@U123|name> and <@U123> become U123; @cfo becomes cfo."""
    if m := re.fullmatch(r"<@([A-Z0-9]+)(\|[^>]*)?>", token):
        return m[1]
    return token.lstrip("@").lower()


def _alias(token: str) -> str:
    a = token.lstrip("@").lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,29}", a):
        raise CommandError("Names use letters, digits, dots and dashes, for example: cfo")
    return a


def parse(text: str) -> Command:
    w = _words(text)
    if not w or w[0].lower() == "help":
        return Command("help")
    name, rest = w[0].lower(), w[1:]
    low = [x.lower() for x in rest]
    if name == "people" and not rest:
        return Command("people")
    if name == "check" and len(rest) >= 2:
        return Command("check", person=person(rest[0]), type="other", fields={"detail": " ".join(rest[1:])})
    if name == "pay" and len(rest) in (4, 6) and low[2] == "to" and (len(rest) == 4 or low[4] == "for"):
        f = {"amount": rest[0].replace(",", ""), "currency": rest[1].upper(), "payee": rest[3]}
        return Command("request", type="money_transfer", fields=f | ({"reason": rest[5]} if len(rest) == 6 else {}))
    if name == "bank-change" and len(rest) in (3, 5) and low[1] == "to" and (len(rest) == 3 or low[3] == "for"):
        f = {"payee": rest[0], "new_details": rest[2]}
        return Command("request", type="bank_detail_change", fields=f | ({"reason": rest[4]} if len(rest) == 5 else {}))
    if name == "pair" and len(rest) == 2:
        return Command("pair", person=person(rest[0]), alias=_alias(rest[1]))
    if name == "confirm" and len(rest) >= 2:
        return Command("confirm", alias=_alias(rest[0]), code=re.sub(r"\D", "", "".join(rest[1:])))
    if name == "unpair" and len(rest) == 1:
        return Command("unpair", alias=_alias(rest[0]))
    raise CommandError(HELP)
