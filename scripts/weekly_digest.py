#!/usr/bin/env python3
"""Write the Friday newsletter draft from the generated index (#1015).

    python3 scripts/weekly_digest.py [--date YYYY-MM-DD] [--index index.json]
                                     [--out-dir digests]

Reads ``index.json`` and writes ``digests/<date>.md``. It only writes that
file: it never sends anything and never touches the network. ``--date``
defaults to today in UTC; run it after the day's hunt so that day's offers
are in. Every rule below is computed from dates, for the 7 days that end on
the digest day (``date - 6`` to ``date``):

- Top new offers: added in the window and still live. Three slots go to offers
  open to anyone (``is_open``): one to the highest credit value stated in
  dollars, two to the newest that state none, so token allowances and free
  models are not buried. The other slots go to the highest values left, with
  at most two startup programs in all; when that leaves too few, the list is
  shorter. Open picks are listed first. Community and early (``unverified``)
  offers are left out, because the newsletter promises every pick was checked
  on its official page.
- Ending soon: live offers whose provider-published end date is within the
  next 7 days. ``expiry_date == verified_date`` is how a re-check marks an
  offer as ended, not a published end date, so those are ignored here.
- Pulled this week: offers that stopped being live in the window.
- Deals: one line, worded as paid discounts.

Exit codes: 0 written, 2 bad arguments or unreadable index. Stdlib only.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
_REPO = os.path.join(_HERE, os.pardir)
SITE = "https://freetokens.custats.info"
WINDOW_DAYS = 7
TOP_COUNT = 5
MIN_OPEN = 3
# How many of the MIN_OPEN slots go by recency instead of dollar value.
RECENT_OPEN = 2
MAX_STARTUP = 2
OPEN_CATEGORIES = {"api_provider", "coding", "image", "voice", "video"}
MAX_WORDS = 600
LINE_CHARS = 180
# Longest first; render() steps down until the draft fits MAX_WORDS.
LIST_CAPS = (10, 8, 6, 4, 2)

_MONEY = re.compile(r"(?:\$|\bUSD\s?)(\d[\d,]*(?:\.\d+)?)(?:\s?([KM]\b|million\b))?", re.I)
# In the free-text amount a dollar figure is often a price or a funding limit,
# so it counts only when the same clause goes on to call it credit.
_CREDIT_AFTER = re.compile(r"(?:\s*[–-]\s*\$[\d,.]+[KM]?)?(?!\s+(?:in\s+)?purchased)(?:(?:[^;,.()$]|\.(?=\w)){0,60}\bcredits?\b|\s+value\b)", re.I)
_SPEND_BEFORE = re.compile(r"\b(?:needs?|requires?|purchas\w+|add|paid|spend\w*|at least)\s+(?:>=|≥)?\s*$", re.I)

# Title or amount wording that limits an offer to enterprises or to people who
# already pay. "New and existing customers" and "not an existing customer" do
# not limit it that way, nor does "plus the Free plan" or a plan that is itself
# the gift ("Team plan for scientists").
_RESTRICTED = re.compile(
    r"\benterprise\b"
    r"|\bpaid\b[^;.()]{0,40}\bsubscribers?\b"
    r"|(?<!\bnot )(?<!\bnot an )(?<!\bnew and )(?<!\bnew or )\bexisting (?:paid |paying )?(?:customers?|subscribers?)\b"
    r"|(?<!\bno )\bpaid plan (?:is )?required\b"
    r"|\b(?:requires|needs) an? (?:active )?paid\b"
    r"|(?<!\bno )\b(?:pro|plus(?!\s+(?:the|an?)\b)|max|ultra|team|business)\b(?:[\s,/&+-]+\w+){0,4}?"
    r"[\s,/&+-]+(?:subscribers?\b|customers?\b|plans?\b(?!\s+for\s+[a-z]))",
    re.I,
)
# "pays for usage only, not the Starter or Pro plans" says what the credit does
# not cover, not who may claim it.
_NOT_COVERED = re.compile(r"\bnot (?:for )?the [^;,.()]{0,60}?\bplans?\b", re.I)


def _day(value) -> dt.date | None:
    try:
        return dt.date.fromisoformat(value) if value else None
    except (TypeError, ValueError):
        return None


def _dollars(match: re.Match) -> float:
    scale = {"k": 1e3, "m": 1e6}.get((match.group(2) or "")[:1].lower(), 1)
    return float(match.group(1).replace(",", "")) * scale


def credit_value(offer: dict) -> float:
    """Largest credit value in dollars the offer states; 0 when it states none."""
    title = [_dollars(m) for m in _MONEY.finditer(offer["title"])]
    if any(title):
        return max(title)
    amount = offer["amount"]
    return max(
        (
            _dollars(m)
            for m in _MONEY.finditer(amount)
            if _CREDIT_AFTER.match(amount, m.end()) and not _SPEND_BEFORE.search(amount, 0, m.start())
        ),
        default=0,
    )


def marked_ended(offer: dict) -> bool:
    """A re-check closed the offer on the day it was checked."""
    return bool(offer.get("expiry_date")) and offer["expiry_date"] == offer.get("verified_date")


def is_live(offer: dict, today: dt.date) -> bool:
    if offer.get("status") == "expired" or marked_ended(offer):
        return False
    expiry = _day(offer.get("expiry_date"))
    return expiry is None or expiry >= today


def officially_checked(offer: dict) -> bool:
    return offer.get("listing_type") != "community" and offer.get("verification") != "unverified"


def _in_window(day: dt.date | None, today: dt.date) -> bool:
    return day is not None and today - dt.timedelta(days=WINDOW_DAYS - 1) <= day <= today


def is_open(offer: dict) -> bool:
    """Anyone can claim it: no program to join, no enterprise or paid plan needed."""
    return offer.get("category") in OPEN_CATEGORIES and not _RESTRICTED.search(
        _NOT_COVERED.sub("", f"{offer['title']}\n{offer['amount']}")
    )


def top_new(offers: list, today: dt.date) -> list:
    pool = [
        o
        for o in offers
        if officially_checked(o) and is_live(o, today) and _in_window(_day(o.get("added_date")), today)
    ]
    pool.sort(key=lambda o: o["slug"])
    pool.sort(key=lambda o: o["added_date"], reverse=True)
    # Offers with no dollar value first; a stable sort keeps each group newest first.
    recent = sorted((o for o in pool if is_open(o)), key=lambda o: credit_value(o) > 0)
    pool.sort(key=credit_value, reverse=True)

    picks = [o for o in pool if is_open(o)][: MIN_OPEN - RECENT_OPEN]
    picks += [o for o in recent if o not in picks][:RECENT_OPEN]
    startups = 0
    for offer in pool:
        if len(picks) == TOP_COUNT:
            break
        startup = offer["category"] == "startup_program"
        if offer in picks or (startup and startups == MAX_STARTUP):
            continue
        startups += startup
        picks.append(offer)
    return sorted((o for o in pool if o in picks), key=is_open, reverse=True)


def ending_soon(offers: list, today: dt.date) -> list:
    last = today + dt.timedelta(days=WINDOW_DAYS)
    soon = [
        o
        for o in offers
        if o.get("expiry_date") and officially_checked(o) and is_live(o, today) and _day(o["expiry_date"]) <= last
    ]
    return sorted(soon, key=lambda o: (o["expiry_date"], o["slug"]))


def pulled(offers: list, today: dt.date) -> list:
    def ended_on(offer: dict) -> dt.date | None:
        expiry = _day(offer.get("expiry_date"))
        # A published end date is the last live day; a re-check mark is not.
        return expiry if expiry is None or marked_ended(offer) else expiry + dt.timedelta(days=1)

    gone = [o for o in offers if _in_window(ended_on(o), today)]
    return sorted(gone, key=lambda o: (o["expiry_date"], o["slug"]))


def running_deals(deals: list, today: dt.date) -> int:
    day = today.isoformat()
    return sum(1 for d in deals if (d.get("start_date") or day) <= day <= d["expiry_date"])


def human(day: str) -> str:
    date = dt.date.fromisoformat(day)
    return f"{date:%b} {date.day}, {date.year}"


def escape(text: str) -> str:
    return re.sub(r"([\\\[\]*_`<>])", r"\\\1", " ".join(text.split()))


def one_line(text: str, limit: int = LINE_CHARS) -> str:
    """The stated amount, cut at a clause boundary when it is long."""
    text = " ".join(text.split())
    if len(text) <= limit:
        return text.rstrip(".")
    head = text[: limit + 1]
    cuts = [m.start() for m in re.finditer(r"[;,](?=\s)|\s\(", head) if head.count("(", 0, m.start()) == head.count(")", 0, m.start())]
    cut = head.rfind(" ")
    # Prefer a clause end, unless it would throw most of the line away; never
    # stop inside a parenthesis.
    if cuts and (cuts[-1] >= limit // 3 or head.count("(", 0, cut) != head.count(")", 0, cut)):
        cut = cuts[-1]
    return head[:cut].rstrip(" ;,.") + " (more terms on the offer page)"


def offer_link(offer: dict) -> str:
    return f"[{escape(offer['title'])}]({SITE}/offers/{offer['slug']}.html)"


def _render(index: dict, today: dt.date, cap: int) -> str:
    offers = index["offers"]
    picks, soon, gone = top_new(offers, today), ending_soon(offers, today), pulled(offers, today)
    out = [f"# Free AI Credits: {human(today.isoformat())}", ""]
    if picks:
        noun = "offer" if len(picks) == 1 else "offers"
        out += [
            "The best new free AI credits of the last 7 days, each checked on its official page.",
            "",
            f"## Top {len(picks)} new {noun}",
            "",
        ]
        for i, offer in enumerate(picks, start=1):
            line = f"{i}. {offer_link(offer)}: {escape(one_line(offer['amount']))}."
            if offer.get("category") == "ambassador":
                line += " Requires an application, selection and content work."
            if offer.get("expiry_date"):
                line += f" Ends {human(offer['expiry_date'])}."
            out.append(line)
    else:
        out.append("No new offers passed our checks in the last 7 days.")
    if soon:
        out += ["", "## Ending soon", ""]
        out += [f"- {offer_link(o)}: ends {human(o['expiry_date'])}" for o in soon[:cap]]
        if len(soon) > cap:
            out += ["", f"And {len(soon) - cap} more: [offers ending soonest]({SITE}/?sort=expiring)."]
    out += ["", "## Pulled this week", ""]
    if gone:
        names = "; ".join(escape(o["title"]) for o in gone[:cap])
        more = f"; and {len(gone) - cap} more" if len(gone) > cap else ""
        noun = "offer" if len(gone) == 1 else "offers"
        out.append(f"{len(gone)} {noun} ended: {names}{more}. Ended offers move to the [archive]({SITE}/archive.html).")
    else:
        out.append("No offers ended this week.")
    deals = running_deals(index.get("deals", []), today)
    if deals:
        noun = "discount" if deals == 1 else "discounts"
        out += ["", "## Deals", "", f"{deals} paid {noun} on AI plans and tools, for when you are buying anyway: [see the deals]({SITE}/deals.html)."]
    return "\n".join(out) + "\n"


def render(index: dict, today: dt.date) -> str:
    for cap in LIST_CAPS:
        text = _render(index, today, cap)
        if len(text.split()) <= MAX_WORDS:
            break
    return text


def main(argv: list | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--date", help="digest day, YYYY-MM-DD (default: today, UTC)")
    parser.add_argument("--index", default=os.path.join(_REPO, "index.json"))
    parser.add_argument("--out-dir", default=os.path.join(_REPO, "digests"))
    args = parser.parse_args(argv)
    today = _day(args.date) if args.date else dt.datetime.now(dt.timezone.utc).date()
    if today is None:
        print(f"error: --date must be YYYY-MM-DD, got {args.date!r}", file=sys.stderr)
        return 2
    try:
        with open(args.index, encoding="utf-8") as handle:
            index = json.load(handle)
        text = render(index, today)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"error: {args.index}: {exc!r}", file=sys.stderr)
        return 2
    built = str(index.get("generated_at", ""))[:10]
    if built != today.isoformat():
        print(f"warning: index was built on {built or 'an unknown day'}, digest day is {today}", file=sys.stderr)
    os.makedirs(args.out_dir, exist_ok=True)
    path = os.path.join(args.out_dir, f"{today}.md")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(text)
    print(os.path.relpath(path))
    return 0


if __name__ == "__main__":
    sys.exit(main())
