# Offer Schema (`offers/*.yaml`)

One YAML file per free-AI-credit offer. The file name is the offer slug:
lowercase, hyphen-separated, ASCII, no trailing hyphen — e.g.
`google-cloud-300-free-trial.yaml`. The slug must be stable once published;
it becomes the offer's identity in the JSON index and URLs.

## Fields

Exactly ten fields. All are required; unknown fields are rejected by the
build validator. Community offers (#748) add their own fields, listed under
*Community offers* below.

| Field           | Type                  | Required | Nullability | Description |
|-----------------|-----------------------|----------|-------------|-------------|
| `title`         | string (non-empty)    | yes      | no          | Human-readable offer name shown on cards. |
| `provider`      | string (non-empty)    | yes      | no          | Company or product offering the credit. |
| `category`      | enum (string)         | yes      | no          | One of: `api_provider`, `coding`, `image`, `voice`, `video`, `startup_program`, `student`, `oss_program`, `ambassador`. |
| `amount`        | string (non-empty)    | yes      | no          | Free value in human terms, e.g. `$300 in credits` or `10k credits/month`. |
| `expiry_date`   | date or null          | yes      | **yes**     | Date the offer stops being claimable, `YYYY-MM-DD`. `null` = ongoing offer with no fixed end date. |
| `source_url`    | URL string            | yes      | no          | Official provider page where the offer is described. Must start with `http://` or `https://`. An early offer (`verification: unverified`) points at the public post it rests on. |
| `verified_date` | date                  | yes      | no          | Date the curator last confirmed the offer is live and claimable, `YYYY-MM-DD`. This is the **Last checked** date. |
| `verification` | enum (string)         | yes      | no          | Evidence level: `social_proof` or `unverified`. |
| `review_status` | enum (string)        | yes      | no          | Curator testing state: `verified`, `unverified`, `under-review`, or `to-be-verified`. |
| `signup`       | enum (string)         | yes      | no          | Whether claiming needs an account: `none` or `required`. |

### Trust vocabulary (`verification` and `review_status`)

Two **independent** axes qualify every offer, and in ordinary speech both are
"verification", so the exact meaning of each value is fixed here. The site's
hover-free legend, its row badges and hover text, its structured data and its
`llms.txt` / `llms-full.txt` exports all render these definitions;
`app/scripts/trust-vocabulary.mjs` is the machine-readable copy of this table
and the single source the code reads.

`review_status` — how far the **curator** has reviewed the listing:

| Value            | Shown as        | Meaning | Claim attempt |
|------------------|-----------------|---------|---------------|
| `verified`       | reviewed        | The curator has read the listing against the provider's own source and its terms match what is listed. | Not attested: this value does not say the curator completed the claim. |
| `under-review`   | under review    | The curator is testing the listing now. | In progress; the outcome is not recorded yet. |
| `unverified`     | not reviewed    | The curator has not reviewed the listing firsthand yet. | Not attested. |
| `to-be-verified` | to be verified  | The listing's current details need follow-up verification before they can be relied on. | Not attested. |

`verification` — what the offer's **terms** rest on (its evidence level):

| Value          | Shown as            | Meaning | Claim attempt |
|----------------|---------------------|---------|---------------|
| `social_proof` | corroborated        | The offer's terms are corroborated by the provider's own site plus at least one social or community source. | This axis says nothing about claim attempts — `review_status` carries that answer. |
| `unverified`   | early (unconfirmed) | Public posts describe this early offer, but its terms are not yet on the provider's own site, so treat every term as unconfirmed. | Same: the review status carries that answer. |

Rules:

- **The axes combine freely and never contradict each other.**
  `review_status: verified` with `verification: social_proof` means the curator
  reviewed the listing firsthand *and* its evidence is the provider's own page
  plus social proof. Review status answers "how far has the curator gone?";
  evidence level answers "what do the terms rest on?".
- **No unknown method is promoted to `verified`.** A value that cannot be read
  or confirmed stays out of the directory (or takes the weakest value the
  evidence supports) — never `verified`/`social_proof` by default.
- `verified_date` is the **Last checked** date: when the entry was last
  confirmed against its source. It is the listing's freshness, not the offer's
  expiry.
- An offer's `expiry_date` is its **enrollment deadline** — the last date to
  claim — not how long the credits stay valid. When a provider states how long
  claimed credits last, that term lives in `amount`.
- An `ambassador` offer's `amount` may name a concrete benefit with no dollar
  or token figure when it quotes the official program page (full list:
  `skills/offer-hunter/references/trust-and-value.md` → *Ambassador
  exemption*). Such offers are exempt from the offer-hunter's value floor
  (#928); vague text such as "perks" is never an amount.

## Conventions

- **Date format:** `YYYY-MM-DD` everywhere (ISO 8601), e.g. `2026-08-21`.
  Never free-form dates like `Aug 21, 2026`.
- **Nullability:** write `expiry_date: null` (or `~`) for ongoing offers.
  An empty value also parses as null. Never use `N/A`, `none`, or `0`.
- **Category enum:** exactly one of
  `api_provider | coding | image | voice | video | startup_program | student | oss_program | ambassador`.
- **Quoting:** plain scalars need no quotes; quote values containing leading
  or trailing spaces. Values may contain colons (e.g. URLs).
- **No nesting:** files are flat key/value documents — no lists, no maps,
  no anchors. Comments (`#`) are allowed.
- **Verification:** every committed offer must have been checked against its
  `source_url` on (or within a few days of) its `verified_date` (the
  **Last checked** date). Never guess missing fields — mark them unknown and
  leave the offer out until verified; see *Trust vocabulary* above for what
  each `verification` / `review_status` value does and does not claim.

## Example

```yaml
# offers/google-cloud-300-free-trial.yaml
title: Google Cloud Free Trial — $300 Credit
provider: Google Cloud
category: api_provider
amount: $300 in credits (90 days)
expiry_date: null            # ongoing program; per-account window is 90 days
source_url: https://cloud.google.com/free/docs/free-cloud-features
verified_date: 2026-08-21
verification: social_proof
review_status: verified
signup: required
```

## Validation

The canonical machine-readable schema is `schemas/offer.schema.json`
(strict JSON Schema, Draft 2020-12). Two validators enforce it:

```bash
python3 scripts/validate_offers.py   # schema-only check (CI gate)
```

The validator reuses the frozen stdlib content model (`scripts/offer_model.py`,
formerly the Python builder's validator), so local checks and CI cannot
drift; `validate_offers.py` additionally cross-checks the JSON Schema
against the content model's constants.

CI runs the validator on every push touching `offers/**` and on every
pull request (the required check is intentionally unfiltered)
(`.github/workflows/validate.yml`). The Vite app enforces the same rules at
build time: `cd app && npm run build` loads every offer through
`app/scripts/load-offers.mjs` before bundling, so an invalid YAML fails the
app build too — locally and in the deploy workflow.

A file that fails any rule above fails with the offending file and field
named in the error (date errors include a `YYYY-MM-DD` format hint).

## Community offers (`listing_type: community`) — #748

Promo codes and giveaways a person shared in a public post. freetokens does
**not** verify them; only Luong adds one (he sends a link, a small entry PR
goes through the normal gates — `skills/offer-updater/references/community.md`).
A regular offer never carries any of these fields; the validator rejects
them without `listing_type: community`.

| Field                 | Type               | Required                     | Description |
|-----------------------|--------------------|------------------------------|-------------|
| `listing_type`        | `community`        | yes (marks the entry)        | Omit on regular offers. |
| `community_subtype`   | `promo_code` \| `giveaway` | yes                 | A code anyone can redeem, or codes handed to people who enter. |
| `added_by`            | `luong`            | yes                          | The only allowed value. |
| `shared_by_handle`    | string             | yes                          | Poster's bare handle, no `@`. |
| `shared_by_name`      | string             | no                           | Display name as shown on the post. |
| `shared_by_post_date` | date               | yes                          | `YYYY-MM-DD` (UTC) of the post. |
| `promo_code`          | string             | `promo_code` only, required  | The code exactly as posted. |
| `codes_available`     | whole number       | `giveaway` only, optional    | How many codes the post gives away. |
| `entries_close`       | date               | `giveaway` only, optional    | Day entries close; `expiry_date` must equal it. |
| `timezone_note`       | string             | required with `entries_close`| The post's time zone quoted, or `no time zone given`. |

Rules the validator enforces on top: `verification` and `review_status` are
both `unverified`; `source_url` is the post; `verified_date` is the day the
entry was added (the site shows it as "added"). Expiry is ordinary
build-time expiry through `expiry_date`: a giveaway is listed through the
end of its `entries_close` day on the UTC build clock; a promo code expires
on its stated date, or never (`null`).

In the generated `index.json` a community entry carries `listing_type:
"community"` and a nested `community` object — `subtype`, `added_by`,
`shared_by { handle, name?, post_url, post_date }`, and `promo_code`,
`codes_available`, `entries_close`, `timezone_note` when present.
Regular entries carry neither key.

On the site the community badge is the entry's only trust label: no
evidence-level tag, no review-status badge. Because `verification:
unverified` is a placeholder here, the `?verification=` filter never matches
a community entry; `?community=only` / `?community=hide` select them.

## Deals (`deals/<slug>.yaml`) — #809

A deal is a time-limited **discount on a paid AI product**. It is a separate
kind, not an offer: it lives in `deals/` (never `offers/`), renders only on
`/deals.html` and `deals/<slug>.html`, and appears in the `deals` section of
`index.json` and the llms files with `kind: "deal"`. It never counts as a free
offer. Schema: `schemas/deal.schema.json`; wording rules:
`schemas/deal.rules.json`; validator: `scripts/deal_model.py validate`.

| Field | Required | Notes |
|-------|----------|-------|
| `title` | yes | Card title. |
| `provider` | yes | The vendor. |
| `category` | yes | Deal scope only: `ai_subscription`, `coding_agent`, `ai_tool_api`, `agent_compute`. Anything else is rejected. |
| `discount` | yes | As the official page states it, e.g. `50% off the first year`. |
| `regular_price`, `deal_price` | no | Only when the page shows them; `deal_price` needs a non-zero amount. |
| `promo_code` | no | 1-40 letters, digits, `-`, `_`; a code containing `free`, `gratis`, `complimentary` or `nocost` (e.g. `FREE50`), or meaning 100% off (`100OFF`, `100-OFF`, `100PCTOFF`), is rejected. The match is deliberately strict: `FREEDOM50` and `CAREFREE` are rejected too. Field lengths count Unicode code points (an emoji is one). |
| `occasion` | yes | `black_friday`, `cyber_monday`, `christmas_new_year`, `other`. |
| `start_date` | no | `YYYY-MM-DD`, not after `expiry_date`. May be in the future: the file is valid, but the build hides the deal until that day. |
| `expiry_date` | yes | `YYYY-MM-DD`, never `null`: a deal must end. Hidden at build time from the next day. |
| `expiry_note` | no | When the page names no end date and the occasion window end (`scripts/deal_window.py`) was used. |
| `source_url` | yes | The vendor's own `https://` page showing the discount. |
| `verified_date` | yes | `YYYY-MM-DD`, not in the future. |
| `description` | no | Short terms from the official page. |
| `featured` | no | `true` or `false` (default `false`; empty or `null` means not featured; anything else, e.g. `yes` or `1`, is rejected). `true` pins the deal above the others on `/deals.html` (featured deals first, then soonest-ending) and adds a "Featured" label to its card and page; `index.json` and the llms files carry `featured: true` / `featured=true` only on such deals. Still a paid deal, never counted as free. Set only when Luong asks; the deal-hunter never sets it. |

A deal is never labelled free: the keys `amount`, `free`, `is_free`
(and the other `free_keys` in the rules file) are rejected, and so is free
wording ("free", "100% off", "no cost") in the title, discount, prices or
description. Sale windows live in `config/occasions.yaml`;
`python3 scripts/deal_window.py --date YYYY-MM-DD` prints the open window as
JSON (exit 0) or exits 3 when none is open.

## Hackathons (`hackathons/<slug>.yaml`) — #848

A hackathon is an **upcoming event** (AI/ML, LLMs and agents, developer
tools) with prizes or API credits: online events worldwide plus major
in-person ones. It is a separate kind, not an offer: it lives in
`hackathons/` (never `offers/`), renders only on `/hackathons.html` (each
card links out to the event's own page; there are no per-event pages), and
appears in the `hackathons` section of `index.json` and the llms files with
`kind: "hackathon"`. It never counts as a free offer. Schema:
`schemas/hackathon.schema.json`; validator:
`python3 scripts/hackathon_model.py validate [--today YYYY-MM-DD]`, also run
by `scripts/validate_offers.py`.

The file is flat `key: value` lines (no indentation); `themes`, `prizes` and
`location` are one-line JSON values. Every fact is quoted from the event's
own page; a text fact the page does not state is the string `unknown`, a
date it does not state is `null`. Nothing is guessed.

| Field | Required | Notes |
|-------|----------|-------|
| `title` | yes | Event name as the page states it (≤120). |
| `organizer` | yes | Who runs it (≤80). |
| `url` | yes | The event's own `https://` page; the card links here (new tab, `rel="noopener noreferrer"`). |
| `format` | yes | `online`, `in-person` or `hybrid`. |
| `location` | for in-person / hybrid | `{"city": …, "country": …, "region": …}`; `region` is `europe`, `north-america`, `latin-america`, `asia`, `africa`, `middle-east` or `oceania`. `null` (or absent) for online events. City / country may be `unknown`. |
| `start_date`, `end_date` | yes (nullable) | `YYYY-MM-DD` or `null`; start not after end. |
| `registration_deadline` | yes (nullable) | `YYYY-MM-DD` or `null`; not after `end_date`. At least one of `registration_deadline` and `end_date` must be set. |
| `themes` | yes | 1-6 short tags from the page (≤40 each), e.g. `["AI agents", "Developer tools"]`. |
| `prizes` | yes | `{"lines": [...], "total": "..."}`: up to 8 per-place lines quoted verbatim (≤200 each; may be empty) and the total as the page states it, or `unknown` (≤80). |
| `credits` | no | API / cloud credits for participants, quoted from the page (≤300). Omit when the page names none. |
| `eligibility` | yes | Who may enter, quoted, or `unknown` (≤400). |
| `existing_work_rule` | yes | The rule on pre-existing work, quoted, or `unknown` (≤400). |
| `source_url` | yes | The `https://` page the facts were checked on (event page or its rules page). |
| `verified_at` | yes | `YYYY-MM-DD`, not in the future. |

An event must offer something: at least one prize line, a known prize total
or a `credits` line. The build lists an event through its closing day —
`registration_deadline`, or `end_date` when the page states no deadline — and
hides it from the next day (UTC build clock, ADR 0001). `/hackathons.html`
sorts by that closing day, nearest first, shows a "closes today / tomorrow /
in N days" badge counted from the build day ("ends …" plus a visible
"reg. deadline not stated" label when only the end date is known),
an "Event page →" link out on every card, and filters by format (`?format=online|in-person`; hybrid events
match both) and region (`?region=`, in-person and hybrid events only).
Fictional test fixtures live in `tests/fixtures/hackathons/`; never copy
them into `hackathons/`.

## Detail files (`offers/details/<slug>.json`) — optional

Summary cards stay lean; richer per-offer content lives in an **optional**
JSON sidecar next to the offer: `offers/details/<slug>.json`, where
`<slug>` matches an existing offer file name exactly (an orphan detail file
is a build error). Documents are strict JSON, parsed with the standard
library and validated against `schemas/offer-detail.schema.json`
(Draft 2020-12, `additionalProperties: false`). Every field is optional,
but at least one must be present:

| Field          | Type            | Limits                     | Description |
|----------------|-----------------|----------------------------|-------------|
| `summary`      | string          | 1–2000 chars               | Detailed description shown inside the offer's detail card. |
| `claim_steps`  | list of strings | 1–12 steps, ≤300 chars each| Ordered how-to-claim instructions rendered as an `<ol>`. |
| `social_proof` | list of objects | 1–10 entries                | Evidence entries rendered as embed-style cards (see below). |

Social-proof entries carry a required `type` plus type-specific fields:

| Type          | Required fields              | Optional fields |
|---------------|------------------------------|-----------------|
| `x`           | `url`, `author`, `text`      | `handle` |
| `reddit`      | `url`, `author`, `text`      | `community` |
| `link`        | `url`, `title`               | `text` |
| `screenshot`  | `image` (site-relative path), `caption` | — |

Rules:

- **Evidence only.** Every entry must point at a real post or source you
  have visited. Never guess URLs or invent quotes — unverified claims stay
  out of the directory.
- **No third-party embed scripts.** X/Reddit posts are rendered as static,
  build-time quote cards linking out to the platform, keeping the page
  free of third-party trackers (privacy policy §"Who else receives data").
- **Screenshots** reference assets committed under `app/public/` (served at
  the site root) via a relative `image` path such as
  `assets/shots/pricing.png`; absolute paths and `..` segments are rejected.
- Text limits: `text`/`caption` ≤500 chars; other strings ≤200 chars.

Example:

```json
{
  "summary": "GitHub Copilot Free grants every developer 2,000 completions and 50 chats per month.",
  "claim_steps": [
    "Sign in to GitHub.",
    "Select the Free plan on the Copilot plans page."
  ],
  "social_proof": [
    {
      "type": "link",
      "url": "https://github.blog/news-insights/product-news/github-copilot-in-vscode-free/",
      "title": "Announcing GitHub Copilot Free",
      "text": "Today we are launching GitHub Copilot Free."
    }
  ]
}
```

## Guide pages (`config/startup-layers.yaml`, end reasons) — #1016

`/startup-credits.html` and `/ended.html` are computed at build time by
`app/scripts/load-guides.mjs` into `app/src/data/guides.json`; nothing is added
to `index.json`.

- **Layers:** `config/startup-layers.yaml` maps a provider name to `cloud`,
  `models`, `data` or `tools`. A live `startup_program` offer from a provider
  not listed there still shows, under "More programs". `ambassadors` and
  `exclude` list offer slugs.
- **Total:** the sum of the largest US dollar credit figure each live program
  states in `amount`. Funding limits, plan prices, "value", matched or bought
  credit and other currencies never count. The headline rounds it down (whole
  millions, or $100K steps below $1M); the page body states the exact sum.
- **Overrides** (same file, by offer slug): `counted_usd` sets the counted
  dollars when the headline amount includes matched or paid credit; `gated` /
  `open` correct whether a program needs an investor, accelerator or partner;
  `open_tier_usd` is the part of a gated program a self-funded startup can get.
  Re-check an entry when its offer's `amount` changes.
- **End reason:** start a comment in the offer file with `# Ended:` (or
  `# Expired:`) and the page quotes its first sentence. Without one it shows
  "Reached the end date listed on the offer" when the date was listed before
  the end, else "Ended (checked on the official page)".

## Always free list (`config/always-free.yaml`) — curated

A curated list of dependable, ongoing offers (#612). It fed the home page's
**Always free** shelf, which has since been removed; the list is still
validated and carried in the index for later use. Membership is a **curated
list**, not a data rule and not a schema field: the curator decides, and the
decision is reviewed like any other change.

- **Location:** `config/always-free.yaml`, deliberately outside `offers/` —
  every `offers/*.yaml` is read as an offer, so the list cannot live there.
- **Format:** a YAML sequence of offer slugs, one `- <slug>` per line, in the
  curator's order.
  Comments and blank lines are allowed.
- **What belongs on it:** an offer with `expiry_date: null` whose provider
  dependably keeps *some* free access available (rotating free models,
  `:free` tiers) — e.g. Kilo Code, Cline, OpenCode. Prefer slugs over provider
  names; one slug per offer.
- **Validation:** `python3 scripts/validate_offers.py` and the app build
  (`app/scripts/load-offers.mjs`) both fail when a line is not a plain slug
  item, a slug is listed twice, or a slug names no offer. Deleting an offer
  file therefore means removing its slug here in the same change.
- **Generated index:** the build copies the list into `offers.json` /
  `index.json` as the top-level `always_free` array
  (`schemas/offers-index.schema.json`).
