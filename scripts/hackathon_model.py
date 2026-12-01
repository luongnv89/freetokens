#!/usr/bin/env python3
"""Hackathon content model (#848): upcoming hackathons, never free offers.

A hackathon is one ``hackathons/<slug>.yaml`` file (schema:
``schemas/hackathon.schema.json``). Hackathons live apart from ``offers/``
on purpose: the offer loader reads every subfolder of ``offers/``, so an
event kept there would be counted as a free offer.

The file is a flat ``key: value`` document like an unverified lead: no
indented lines; ``themes``, ``prizes`` and ``location`` are single-line JSON
values. The rules here mirror ``app/scripts/load-hackathons.mjs`` so the CI
gate and the build reject the same files:

- every field in the schema's ``required`` list is present (dates may be
  ``null`` = not stated on the page; text says ``unknown``)
- ``format`` is online | in-person | hybrid; ``location`` {city, country,
  region} is required for in-person and hybrid events and must be null or
  absent for online ones
- at least one of ``registration_deadline`` and ``end_date`` is set, so the
  build can tell when to hide the event; start <= end, deadline <= end
- an event offers something: a quoted prize line, a known prize total or a
  ``credits`` line
- ``verified_at`` is never after ``today``

An event is listed while its closing day (``registration_deadline``, else
``end_date``) is today or later (``is_listed``). Every date check takes an
injected ``today`` so tests never read the clock.

Stdlib only. CLI::

    python3 scripts/hackathon_model.py validate [--today YYYY-MM-DD] [PATH ...]

validates the given files (default: every ``hackathons/*.yaml``), exits 0
when all are valid and 1 naming the file and field otherwise.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from offer_model import OfferError  # noqa: E402

_HERE = os.path.dirname(os.path.abspath(__file__))

REQUIRED_FIELDS = (
    "title",
    "organizer",
    "url",
    "format",
    "start_date",
    "end_date",
    "registration_deadline",
    "themes",
    "prizes",
    "eligibility",
    "existing_work_rule",
    "source_url",
    "verified_at",
)
OPTIONAL_FIELDS = ("location", "credits")
FIELDS = REQUIRED_FIELDS + OPTIONAL_FIELDS
FORMATS = ("online", "in-person", "hybrid")
REGIONS = (
    "europe",
    "north-america",
    "latin-america",
    "asia",
    "africa",
    "middle-east",
    "oceania",
)
LOCATION_KEYS = ("city", "country", "region")
PRIZE_KEYS = ("lines", "total")
DATE_FIELDS = ("start_date", "end_date", "registration_deadline")
TEXT_FIELDS = ("title", "organizer", "eligibility", "existing_work_rule")
URL_FIELDS = ("url", "source_url")
LIMITS = {
    "title": 120,
    "organizer": 80,
    "credits": 300,
    "eligibility": 400,
    "existing_work_rule": 400,
    "theme": 40,
    "prize_line": 200,
    "prize_total": 80,
    "city": 80,
    "country": 80,
}
MAX_THEMES = 6
MAX_PRIZE_LINES = 8
UNKNOWN = "unknown"
SLUG_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
HACKATHONS_DIRNAME = "hackathons"


class HackathonError(OfferError):
    """A hackathon file breaks the schema (subclass so offer gates catch it)."""


def utc_today() -> dt.date:
    return dt.datetime.now(dt.timezone.utc).date()


def _parse_value(raw: str, filename: str, lineno: int):
    value = raw.strip()
    if value.lower() in ("null", "~", ""):
        return None
    if value[0] in '["{':
        try:
            return json.loads(value)
        except json.JSONDecodeError as exc:
            raise HackathonError(f"{filename}:{lineno}: invalid JSON value ({exc.msg})") from None
    if len(value) >= 2 and value[0] == "'" and value.endswith("'"):
        return value[1:-1].replace("''", "'")
    return value


def parse_hackathon_text(text: str, filename: str) -> dict:
    """Parse the flat key: value subset (JSON for lists and objects)."""
    data: dict = {}
    # Split like load-hackathons.mjs (/\r?\n/), not str.splitlines(), which
    # also breaks on U+2028, U+0085, \f and a lone \r inside a quote.
    for lineno, line in enumerate(text.split("\n"), start=1):
        if line.endswith("\r"):
            line = line[:-1]
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if line[0] in " \t":
            raise HackathonError(
                f"{filename}:{lineno}: nested/indented lines are not allowed "
                "(hackathon files are flat; write lists and objects as one-line JSON)"
            )
        key, sep, rest = line.partition(":")
        key = key.strip()
        if not sep or not key or " " in key:
            raise HackathonError(f"{filename}:{lineno}: expected 'key: value'")
        if key in data:
            raise HackathonError(f"{filename}:{lineno}: duplicate field {key!r}")
        data[key] = _parse_value(rest, filename, lineno)
    return data


def _date(value, field: str, filename: str) -> dt.date:
    if not isinstance(value, str) or not DATE_RE.match(value):
        raise HackathonError(f"{filename}: {field} must be a YYYY-MM-DD date, got {value!r}")
    try:
        return dt.date.fromisoformat(value)
    except ValueError:
        raise HackathonError(f"{filename}: {field} must be a YYYY-MM-DD date, got {value!r}") from None


def _text(value, field: str, filename: str, limit: int) -> str:
    if not isinstance(value, str) or not value.strip():
        raise HackathonError(f"{filename}: {field} must be a non-empty string")
    if len(value) > limit:
        raise HackathonError(f"{filename}: {field} is longer than {limit} characters")
    return value.strip()


def _https(value, field: str, filename: str) -> str:
    if not isinstance(value, str) or not value.startswith("https://") or any(c.isspace() for c in value):
        raise HackathonError(f"{filename}: {field} must be a plain https:// URL")
    return value


def _location(value, filename: str):
    if not isinstance(value, dict):
        raise HackathonError(f"{filename}: location must be a JSON object {{city, country, region}}")
    keys = set(value)
    if keys != set(LOCATION_KEYS):
        raise HackathonError(
            f"{filename}: location must have exactly the keys city, country, region "
            f"(got {', '.join(sorted(keys)) or 'none'})"
        )
    location = {
        "city": _text(value["city"], "location.city", filename, LIMITS["city"]),
        "country": _text(value["country"], "location.country", filename, LIMITS["country"]),
        "region": value["region"],
    }
    if location["region"] not in REGIONS:
        raise HackathonError(
            f"{filename}: location.region {location['region']!r} is not one of {', '.join(REGIONS)}"
        )
    return location


def _prizes(value, filename: str) -> dict:
    if not isinstance(value, dict) or set(value) != set(PRIZE_KEYS):
        raise HackathonError(f"{filename}: prizes must be a JSON object with exactly the keys lines, total")
    lines = value["lines"]
    if not isinstance(lines, list):
        raise HackathonError(f"{filename}: prizes.lines must be a list of quoted prize lines")
    if len(lines) > MAX_PRIZE_LINES:
        raise HackathonError(f"{filename}: prizes.lines has more than {MAX_PRIZE_LINES} lines")
    return {
        "lines": [_text(line, "prizes.lines[]", filename, LIMITS["prize_line"]) for line in lines],
        "total": _text(value["total"], "prizes.total", filename, LIMITS["prize_total"]),
    }


def _themes(value, filename: str) -> list:
    if not isinstance(value, list) or not value:
        raise HackathonError(f"{filename}: themes must be a non-empty list of strings")
    if len(value) > MAX_THEMES:
        raise HackathonError(f"{filename}: themes has more than {MAX_THEMES} entries")
    return [_text(theme, "themes[]", filename, LIMITS["theme"]) for theme in value]


def validate_hackathon(data: dict, filename: str, today: dt.date | None = None) -> dict:
    """Validate one parsed hackathon; return its index entry (kind + slug + fields)."""
    slug = os.path.basename(filename)
    for suffix in (".yaml", ".yml"):
        if slug.endswith(suffix):
            slug = slug[: -len(suffix)]
    if not SLUG_RE.match(slug):
        raise HackathonError(f"{filename}: file name must be a lowercase hyphenated slug")

    missing = [f for f in REQUIRED_FIELDS if f not in data]
    if missing:
        raise HackathonError(f"{filename}: missing required field(s): {', '.join(missing)}")
    unknown = sorted(k for k in data if k not in FIELDS)
    if unknown:
        raise HackathonError(f"{filename}: unknown field(s): {', '.join(unknown)}")

    entry: dict = {"kind": "hackathon", "slug": slug}
    for field in TEXT_FIELDS:
        entry[field] = _text(data[field], field, filename, LIMITS[field])
    for field in URL_FIELDS:
        entry[field] = _https(data[field], field, filename)

    fmt = data["format"]
    if fmt not in FORMATS:
        raise HackathonError(f"{filename}: format {fmt!r} is not one of {', '.join(FORMATS)}")
    entry["format"] = fmt
    location = data.get("location")
    if fmt == "online":
        if location is not None:
            raise HackathonError(f"{filename}: location must be null for an online event")
        entry["location"] = None
    else:
        if location is None:
            raise HackathonError(
                f"{filename}: location {{city, country, region}} is required for a {fmt} event"
            )
        entry["location"] = _location(location, filename)

    dates = {}
    for field in DATE_FIELDS:
        value = data[field]
        dates[field] = None if value is None else _date(value, field, filename)
        entry[field] = value
    start, end, deadline = dates["start_date"], dates["end_date"], dates["registration_deadline"]
    if deadline is None and end is None:
        raise HackathonError(
            f"{filename}: registration_deadline and end_date are both null; "
            "set at least one so the build knows when to hide the event"
        )
    if start and end and start > end:
        raise HackathonError(f"{filename}: start_date {start} is after end_date {end}")
    if deadline and end and deadline > end:
        raise HackathonError(f"{filename}: registration_deadline {deadline} is after end_date {end}")

    entry["themes"] = _themes(data["themes"], filename)
    entry["prizes"] = _prizes(data["prizes"], filename)
    if data.get("credits") is not None:
        entry["credits"] = _text(data["credits"], "credits", filename, LIMITS["credits"])
    if not entry["prizes"]["lines"] and entry["prizes"]["total"] == UNKNOWN and "credits" not in entry:
        raise HackathonError(
            f"{filename}: no prize lines, prize total or credits; an event is listed only "
            "when its page shows prizes or API credits"
        )

    verified = _date(data["verified_at"], "verified_at", filename)
    day = today or utc_today()
    if verified > day:
        raise HackathonError(f"{filename}: verified_at {verified} is in the future (today is {day})")
    entry["verified_at"] = data["verified_at"]
    return entry


def closing_date(hackathon: dict) -> dt.date:
    """The day registration closes: registration_deadline, else end_date."""
    return dt.date.fromisoformat(hackathon["registration_deadline"] or hackathon["end_date"])


def is_listed(hackathon: dict, today: dt.date) -> bool:
    """Listed through its closing day, hidden from the next (build clock)."""
    return closing_date(hackathon) >= today


def sort_hackathons(hackathons: list) -> list:
    """Nearest closing day first, then title, then slug."""
    return sorted(hackathons, key=lambda h: (closing_date(h), h["title"], h["slug"]))


def hackathon_paths(hackathons_dir: str) -> list:
    """hackathons/*.yaml; any other entry in the folder is an error."""
    if not os.path.isdir(hackathons_dir):
        return []
    paths = []
    for name in sorted(os.listdir(hackathons_dir)):
        full = os.path.join(hackathons_dir, name)
        if name.endswith(".yaml") and os.path.isfile(full):
            paths.append(full)
        elif name != ".gitkeep":
            raise HackathonError(
                f"{full}: unexpected entry in {hackathons_dir}; hackathons are <slug>.yaml files only"
            )
    return paths


def load_hackathon(path: str, today: dt.date | None = None) -> dict:
    with open(path, encoding="utf-8") as fh:
        return validate_hackathon(parse_hackathon_text(fh.read(), path), path, today)


def load_hackathons(hackathons_dir: str, today: dt.date | None = None) -> list:
    """Validate every hackathon file (closed ones too)."""
    return [load_hackathon(path, today) for path in hackathon_paths(hackathons_dir)]


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Hackathon content model (#848).")
    sub = parser.add_subparsers(dest="command", required=True)
    val = sub.add_parser("validate", help="validate hackathon files")
    val.add_argument("paths", nargs="*", help="hackathon files (default: every hackathons/*.yaml)")
    val.add_argument("--today", help="YYYY-MM-DD clock for date checks (default: UTC today)")
    val.add_argument("--hackathons-dir", default=os.path.join(_HERE, os.pardir, HACKATHONS_DIRNAME))
    args = parser.parse_args(argv)
    try:
        today = _date(args.today, "--today", "hackathon_model") if args.today else utc_today()
        paths = args.paths or hackathon_paths(args.hackathons_dir)
        hackathons = [load_hackathon(path, today) for path in paths]
    except (OfferError, OSError) as exc:
        print(f"validation failed: {exc}", file=sys.stderr)
        return 1
    for hackathon in hackathons:
        state = "open" if is_listed(hackathon, today) else "closed (hidden at build)"
        print(f"OK {hackathon['slug']}: {state}")
    print(f"validated {len(hackathons)} hackathons: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
