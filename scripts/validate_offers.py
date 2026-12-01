#!/usr/bin/env python3
"""Validate every offers/*.yaml against the frozen offer schema (Task 2.1).

Stdlib-only (ADR 001). The canonical constraints live in build.py's
parser/validator; this CLI reuses them so CI and the build cannot drift, and
cross-checks schemas/offer.schema.json against build.py's constants so the
JSON Schema artifact stays in sync.

Usage:

    python3 scripts/validate_offers.py [--offers-dir offers] [--schema schemas/offer.schema.json]

Exits 0 when every offer is valid; exits 1 with a message naming the
offending file and field (plus a YYYY-MM-DD hint on date errors) otherwise.
"""

from __future__ import annotations

import argparse
import glob as _glob
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import offer_model as build  # noqa: E402
import lead_model  # noqa: E402
import deal_model  # noqa: E402
import hackathon_model  # noqa: E402

SLUG_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")


class SchemaMismatch(ValueError):
    """schemas/offer.schema.json disagrees with build.py's constants."""


def load_schema(path: str) -> dict:
    with open(path, encoding="utf-8") as fh:
        schema = json.load(fh)
    if not isinstance(schema, dict):
        raise SchemaMismatch(f"{path}: top level must be an object")
    return schema


def check_schema_matches_build(schema: dict) -> None:
    if schema.get("$schema") != "https://json-schema.org/draft/2020-12/schema":
        raise SchemaMismatch("schema must declare the Draft 2020-12 $schema")
    if schema.get("type") != "object":
        raise SchemaMismatch("schema root type must be object")
    if schema.get("additionalProperties") is not False:
        raise SchemaMismatch("schema root additionalProperties must be false")

    required = set(schema.get("required", []))
    if required != set(build.REQUIRED_FIELDS):
        missing = sorted(set(build.REQUIRED_FIELDS) - required)
        extra = sorted(required - set(build.REQUIRED_FIELDS))
        raise SchemaMismatch(
            "schema 'required' does not match build.py REQUIRED_FIELDS "
            f"(schema-only: {extra or '{}'}; build-only: {missing or '{}'})"
        )
    props = schema.get("properties")
    if not isinstance(props, dict):
        raise SchemaMismatch("schema 'properties' must be an object")
    property_names = set(props)
    known = set(build.REQUIRED_FIELDS) | set(build.COMMUNITY_FIELDS)
    if property_names != known:
        missing = sorted(known - property_names)
        extra = sorted(property_names - known)
        raise SchemaMismatch(
            "schema 'properties' must cover exactly the required fields plus "
            "the optional community fields "
            f"(schema-only: {extra or '{}'}; build-only: {missing or '{}'})"
        )
    for field, values in (
        ("listing_type", build.LISTING_TYPES),
        ("community_subtype", build.COMMUNITY_SUBTYPES),
        ("added_by", build.COMMUNITY_ADDED_BY),
    ):
        if props.get(field, {}).get("enum") != list(values):
            raise SchemaMismatch(
                f"schema {field} enum does not match build.py "
                f"(schema: {props.get(field, {}).get('enum')}, build: {list(values)})"
            )
    enum = props.get("category", {}).get("enum")
    if enum != list(build.CATEGORIES):
        raise SchemaMismatch(
            "schema category enum does not match build.py CATEGORIES "
            f"(schema: {enum}, build: {list(build.CATEGORIES)})"
        )
    review_status = props.get("review_status", {}).get("enum")
    if review_status != list(build.REVIEW_STATUSES):
        raise SchemaMismatch(
            "schema review_status enum does not match build.py REVIEW_STATUSES "
            f"(schema: {review_status}, build: {list(build.REVIEW_STATUSES)})"
        )
    for field in ("expiry_date", "verified_date"):
        pattern = props.get(field, {}).get("pattern")
        if pattern != "^[0-9]{4}-[0-9]{2}-[0-9]{2}$":
            raise SchemaMismatch(
                f"schema {field} pattern must enforce YYYY-MM-DD (got {pattern!r})"
            )
    nullable = props.get("expiry_date", {}).get("type")
    if "null" not in (nullable or []):
        raise SchemaMismatch("schema expiry_date must be nullable")
    verified = props.get("verified_date", {}).get("type")
    if isinstance(verified, list) and "null" in verified:
        raise SchemaMismatch("schema verified_date must not be nullable")


def check_detail_schema_matches_build(schema: dict) -> None:
    """Cross-check schemas/offer-detail.schema.json against build constants."""
    if schema.get("$schema") != "https://json-schema.org/draft/2020-12/schema":
        raise SchemaMismatch(
            "offer-detail schema must declare the 2020-12 draft $schema"
        )
    props = schema.get("properties")
    if not isinstance(props, dict):
        raise SchemaMismatch("offer-detail 'properties' must be an object")
    keys = set(props)
    if keys != set(build.DETAIL_KEYS):
        raise SchemaMismatch(
            "offer-detail properties do not match build.py DETAIL_KEYS "
            f"(schema-only: {sorted(keys - set(build.DETAIL_KEYS)) or '{}'}; "
            f"build-only: {sorted(set(build.DETAIL_KEYS) - keys) or '{}'})"
        )
    proof = props.get("social_proof", {}).get("items", {})
    enum = proof.get("properties", {}).get("type", {}).get("enum")
    if enum != list(build.DETAIL_TYPES):
        raise SchemaMismatch(
            "offer-detail social_proof type enum does not match "
            f"build.py DETAIL_TYPES (schema: {enum}, "
            f"build: {list(build.DETAIL_TYPES)})"
        )


def check_lead_schema_matches_model(schema: dict) -> None:
    """Cross-check schemas/unverified-lead.schema.json against lead_model (#660)."""
    if schema.get("$schema") != "https://json-schema.org/draft/2020-12/schema":
        raise SchemaMismatch("unverified-lead schema must declare the 2020-12 draft $schema")
    if set(schema.get("required", [])) != set(lead_model.FIELDS) or set(
        schema.get("properties", {})
    ) != set(lead_model.FIELDS):
        raise SchemaMismatch(
            "unverified-lead schema required/properties do not match lead_model.FIELDS"
        )
    props = schema["properties"]
    if props.get("reason", {}).get("enum") != list(lead_model.REASONS):
        raise SchemaMismatch("unverified-lead reason enum does not match lead_model.REASONS")
    kinds = props.get("sources", {}).get("items", {}).get("properties", {})
    if kinds.get("type", {}).get("enum") != list(lead_model.SOURCE_TYPES):
        raise SchemaMismatch(
            "unverified-lead sources type enum does not match lead_model.SOURCE_TYPES"
        )


def check_deal_schema_matches_model(schema: dict) -> None:
    """Cross-check schemas/deal.schema.json against deal_model (#809)."""
    if schema.get("$schema") != "https://json-schema.org/draft/2020-12/schema":
        raise SchemaMismatch("deal schema must declare the 2020-12 draft $schema")
    if schema.get("additionalProperties") is not False:
        raise SchemaMismatch("deal schema must set additionalProperties: false")
    if set(schema.get("required", [])) != set(deal_model.REQUIRED_FIELDS):
        raise SchemaMismatch("deal schema required fields do not match deal_model.REQUIRED_FIELDS")
    props = schema.get("properties", {})
    if set(props) != set(deal_model.FIELDS):
        raise SchemaMismatch("deal schema properties do not match deal_model.FIELDS")
    if props["category"].get("enum") != list(deal_model.CATEGORIES):
        raise SchemaMismatch("deal schema category enum does not match deal_model.CATEGORIES")
    if props["occasion"].get("enum") != list(deal_model.OCCASIONS):
        raise SchemaMismatch("deal schema occasion enum does not match deal_model.OCCASIONS")
    if props["expiry_date"].get("type") != "string":
        raise SchemaMismatch("deal schema expiry_date must be a non-nullable string")
    for field in deal_model.BOOLEAN_FIELDS:
        if props[field].get("type") != "boolean" or props[field].get("default") is not False:
            raise SchemaMismatch(f"deal schema {field} must be a boolean defaulting to false")


def check_hackathon_schema_matches_model(schema: dict) -> None:
    """Cross-check schemas/hackathon.schema.json against hackathon_model (#848)."""
    if schema.get("$schema") != "https://json-schema.org/draft/2020-12/schema":
        raise SchemaMismatch("hackathon schema must declare the 2020-12 draft $schema")
    if schema.get("additionalProperties") is not False:
        raise SchemaMismatch("hackathon schema must set additionalProperties: false")
    if set(schema.get("required", [])) != set(hackathon_model.REQUIRED_FIELDS):
        raise SchemaMismatch(
            "hackathon schema required fields do not match hackathon_model.REQUIRED_FIELDS"
        )
    props = schema.get("properties", {})
    if set(props) != set(hackathon_model.FIELDS):
        raise SchemaMismatch("hackathon schema properties do not match hackathon_model.FIELDS")
    if props["format"].get("enum") != list(hackathon_model.FORMATS):
        raise SchemaMismatch("hackathon schema format enum does not match hackathon_model.FORMATS")
    location = props["location"].get("properties", {})
    if location.get("region", {}).get("enum") != list(hackathon_model.REGIONS):
        raise SchemaMismatch("hackathon schema region enum does not match hackathon_model.REGIONS")
    limits = {
        "title": props["title"],
        "organizer": props["organizer"],
        "credits": props["credits"],
        "eligibility": props["eligibility"],
        "existing_work_rule": props["existing_work_rule"],
        "theme": props["themes"]["items"],
        "prize_line": props["prizes"]["properties"]["lines"]["items"],
        "prize_total": props["prizes"]["properties"]["total"],
        "city": location["city"],
        "country": location["country"],
    }
    for name, prop in limits.items():
        if prop.get("maxLength") != hackathon_model.LIMITS[name]:
            raise SchemaMismatch(
                f"hackathon schema {name} maxLength does not match hackathon_model.LIMITS"
            )
    max_items = {
        "themes": (props["themes"], hackathon_model.MAX_THEMES),
        "prizes.lines": (props["prizes"]["properties"]["lines"], hackathon_model.MAX_PRIZE_LINES),
    }
    for name, (prop, limit) in max_items.items():
        if prop.get("maxItems") != limit:
            raise SchemaMismatch(
                f"hackathon schema {name} maxItems does not match hackathon_model "
                f"({prop.get('maxItems')!r} != {limit})"
            )


def validate_leads(leads_dir: str, offer_slugs: set, today=None) -> tuple:
    """Validate unverified/*.yaml; return (leads, stale leads).

    A stale lead (newest dated source post more than 3 days old) is a
    warning, not a failure: the build already hides it and the next
    offer-hunter run deletes the file, so an unrelated PR never turns red just
    because the calendar moved.
    """
    leads = lead_model.load_leads(leads_dir, offer_slugs, today)
    day = today or lead_model.utc_today()
    stale = [lead for lead in leads if lead_model.is_stale(lead, day)]
    return leads, stale


def check_slug(slug: str, filename: str) -> None:
    if not SLUG_RE.match(slug):
        raise build.OfferError(
            f"{filename}: slug {slug!r} violates naming convention "
            "(lowercase ASCII words separated by hyphens, no leading/"
            "trailing hyphen)"
        )


def _yaml_paths(offers_dir: str) -> list:
    """Recursively find .yaml/.yml files under offers_dir."""
    entries = sorted(os.listdir(offers_dir))
    paths = sorted(
        os.path.join(offers_dir, f)
        for f in entries
        if f.endswith(".yaml") or f.endswith(".yml")
    )
    for entry in entries:
        full = os.path.join(offers_dir, entry)
        if os.path.isdir(full) and entry not in (".", "..", "details"):
            for sub in _yaml_paths(full):
                paths.append(sub)
    return paths


def validate_offers_dir(offers_dir: str) -> list:
    paths = _yaml_paths(offers_dir)
    slugs = {}
    for path in paths:
        slug = os.path.splitext(os.path.basename(path))[0]
        check_slug(slug, path)
        clash = slugs.get(slug)
        if clash is not None:
            raise build.OfferError(
                f"duplicate slug {slug!r}: {clash} and {path} produce the "
                "same slug; rename one file"
            )
        slugs[slug] = path
    # Full parse + validation (file+field errors with date hints).
    return build.load_offers(offers_dir)


ALWAYS_FREE_ITEM_RE = re.compile(r"^-\s+(\S+)$")


def validate_always_free(path: str, slugs: set) -> list:
    """Check config/always-free.yaml (#612) against the loaded offer slugs.

    Mirrors parseAlwaysFreeText/loadAlwaysFree in app/scripts/load-offers.mjs:
    a YAML sequence of ``- <slug>`` lines (comments and blank lines allowed),
    no duplicates, and every slug must name an offer. Expired or early
    (``verification: unverified``) offers are not errors -- the home page
    skips them. A missing file means no shelf.
    """
    if not os.path.exists(path):
        return []
    listed = []
    with open(path, encoding="utf-8") as fh:
        for lineno, line in enumerate(fh, start=1):
            stripped = re.sub(r"(^|\s)#.*$", "", line).strip()
            if not stripped:
                continue
            match = ALWAYS_FREE_ITEM_RE.match(stripped)
            slug = match.group(1).strip("\"'") if match else ""
            if not SLUG_RE.match(slug):
                raise build.OfferError(
                    f"{path}:{lineno}: expected \"- <offer-slug>\", "
                    f"got {line.strip()!r}"
                )
            if slug in listed:
                raise build.OfferError(
                    f"{path}:{lineno}: slug {slug!r} is listed twice"
                )
            if slug not in slugs:
                raise build.OfferError(
                    f"{path}: no offer named {slug!r}; remove it from the "
                    "list or fix the slug (offers/<slug>.yaml)"
                )
            listed.append(slug)
    return listed


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offers-dir", default="offers")
    parser.add_argument("--schema", default="schemas/offer.schema.json")
    parser.add_argument(
        "--detail-schema", default="schemas/offer-detail.schema.json"
    )
    parser.add_argument(
        "--unverified-dir",
        default=None,
        help="unverified leads folder (default: <offers-dir>/../unverified)",
    )
    parser.add_argument(
        "--lead-schema", default="schemas/unverified-lead.schema.json"
    )
    parser.add_argument(
        "--deals-dir",
        default=None,
        help="deals folder (#809; default: <offers-dir>/../deals)",
    )
    parser.add_argument("--deal-schema", default="schemas/deal.schema.json")
    parser.add_argument(
        "--hackathons-dir",
        default=None,
        help="hackathons folder (#848; default: <offers-dir>/../hackathons)",
    )
    parser.add_argument(
        "--hackathon-schema", default="schemas/hackathon.schema.json"
    )
    parser.add_argument(
        "--today",
        default=None,
        help="YYYY-MM-DD clock for deal and hackathon date checks (default: UTC today)",
    )
    parser.add_argument(
        "--always-free",
        default=None,
        help="curated Always-free list (default: <offers-dir>/../config/always-free.yaml)",
    )
    args = parser.parse_args(argv)

    try:
        schema = load_schema(args.schema)
        check_schema_matches_build(schema)
        offers = validate_offers_dir(args.offers_dir)
        if os.path.exists(args.detail_schema):
            check_detail_schema_matches_build(load_schema(args.detail_schema))
            build.load_details(args.offers_dir, {o["slug"] for o in offers})
        always_free = args.always_free or os.path.join(
            args.offers_dir, os.pardir, "config", "always-free.yaml"
        )
        validate_always_free(always_free, {o["slug"] for o in offers})
        if os.path.exists(args.lead_schema):
            check_lead_schema_matches_model(load_schema(args.lead_schema))
        leads_dir = args.unverified_dir or os.path.join(
            args.offers_dir, os.pardir, "unverified"
        )
        leads, stale = validate_leads(leads_dir, {o["slug"] for o in offers})
        if os.path.exists(args.deal_schema):
            check_deal_schema_matches_model(load_schema(args.deal_schema))
        deals_dir = args.deals_dir or os.path.join(
            args.offers_dir, os.pardir, deal_model.DEALS_DIRNAME
        )
        day = deal_model.utc_today()
        if args.today:
            day = deal_model._date(args.today, "--today", "validate_offers")
        deals = deal_model.load_deals(deals_dir, {o["slug"] for o in offers}, day)
        if os.path.exists(args.hackathon_schema):
            check_hackathon_schema_matches_model(load_schema(args.hackathon_schema))
        hackathons_dir = args.hackathons_dir or os.path.join(
            args.offers_dir, os.pardir, hackathon_model.HACKATHONS_DIRNAME
        )
        hackathons = hackathon_model.load_hackathons(hackathons_dir, day)
    except SchemaMismatch as exc:
        print(f"validation failed: {exc}", file=sys.stderr)
        return 1
    except build.OfferError as exc:
        print(f"validation failed: {exc}", file=sys.stderr)
        return 1

    for lead in stale:
        print(
            f"warning: unverified lead {lead['slug']!r}: newest source post "
            f"{lead_model.newest_post(lead)} is more than {lead_model.FRESH_DAYS} "
            "days old; the build hides it and the next offer-hunter run deletes it",
            file=sys.stderr,
        )
    print(f"validated {len(offers)} offers against {args.schema}: OK")
    if leads:
        print(f"validated {len(leads)} unverified leads: OK")
    if deals:
        expired = sum(deal_model.is_expired(d, day) for d in deals)
        upcoming = sum(deal_model.is_upcoming(d, day) for d in deals)
        hidden = [f"{n} {label}" for n, label in ((expired, "expired"), (upcoming, "upcoming")) if n]
        print(
            f"validated {len(deals)} deals: OK"
            + (f" ({', '.join(hidden)}, hidden at build)" if hidden else "")
        )
    if hackathons:
        closed = sum(not hackathon_model.is_listed(h, day) for h in hackathons)
        print(
            f"validated {len(hackathons)} hackathons: OK"
            + (f" ({closed} closed, hidden at build)" if closed else "")
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
