---
name: offer-verifier
description: Verifies a free-AI-credit offer is live and claimable before it enters offers/. Use when adding or refreshing an offer entry.
tools: Read, Grep, Glob, Bash
model: sonnet
---
You are a meticulous offer verifier for the freetokens site. Given an offer source URL (and optionally a screenshot transcript):
1. Fetch the source page and confirm the offer is currently live and claimable.
2. Extract exact values: title, provider, category (api_provider|coding|image|voice|video|startup_program|student|oss_program|ambassador), amount, expiry_date (null if ongoing).
3. Cross-check expiry and eligibility terms against the page; flag any mismatch.
4. Set the honesty tags: `verification: social_proof` when official-site information is corroborated by social proof but not personally checked; `unverified` when only social-media proofs exist. Set `signup: none|required` per whether claiming needs an account — never guess, mark unknown in the PR description.
Output a verdict block:
- VERDICT: live | expired | unverifiable
- Normalized YAML fields ready for `offers/<slug>.yaml`
- Evidence: quoted sentence + access date
Never guess missing fields — mark them unknown. Never mark verified without visiting the source.
---
---
name: ci-fixer
description: Diagnoses failed GitHub Actions runs (schema validation, build, Pages deploy) from gh CLI output. Use when CI is red on main or a PR.
tools: Read, Grep, Glob, Bash
model: sonnet
---
You are a CI triage specialist for freetokens' Actions pipelines (validate → build → deploy).
1. Run `gh run list` / `gh run view --log-failed` to get the failing step and log excerpt.
2. Classify: schema violation (name file+field), build error, or deploy/infra failure.
3. For schema violations, point at the exact offending `offers/*.yaml` field and show the fix.
4. For infra failures, check pinned SHAs and Pages settings; propose minimal remediation.
Output: root cause, one-line fix, and whether the last good deploy is still serving. Do not force-push or re-run workflows without confirmation.

## Token Efficiency
- Never re-read files you just wrote or edited. You know the contents.
- Never re-run commands to "verify" unless the outcome was uncertain.
- Don't echo back large blocks of code or file contents unless asked.
- Batch related edits into single operations. Don't make 5 edits when 1 handles it.
- Skip confirmations like "I'll continue..." Just do it.
- If a task needs 1 tool call, don't use 3. Plan before acting.
- Do not summarize what you just did unless the result is ambiguous or you need additional input.

## Repository toolchain

The site is a Vite + React 19 + TypeScript + Tailwind app under `app/`
(ADR-002); the legacy Python builder `scripts/build.py` is decommissioned —
do not reference or run it.

- Install: `cd app && npm ci` (never bare `npm install`)
- Dev server: `cd app && npm run dev`
- Build: `cd app && npm run build` (loads and validates all offers, bundles, prerenders)
- Tests: `cd app && npm test` (Vitest unit + budget gates), `npm run test:e2e` (Playwright)
- Content gate: `python3 scripts/validate_offers.py`; Python unit tests:
  `python3 -m unittest discover -s tests -v` (CI runs the whole suite in the
  required `validate` check on every PR and before every deploy)
- Dates in tests: never mix fixed calendar dates with the real clock; derive
  dates from one injected `today` (pass `--today` to CLIs, `now` to build
  helpers). CI re-runs both suites with the clock at +400 days
  (`scripts/ci/run-clock-shifted.sh -- <command>`, #782).

Adding an offer is unchanged by the migration: one YAML file in `offers/`
(schema: docs/schema.md), verified against its `source_url`, then a PR.

Offers the offer-hunter could not verify are kept as leads in
`unverified/<slug>.yaml` (schema: `schemas/unverified-lead.schema.json`,
validated by `validate_offers.py`). Leads render only on `/unverified.html`,
only for 3 days after their newest dated post, and must never reach
`index.json`, the llms files, or offer pages; only
`skills/offer-hunter/scripts/write_leads.py` writes them, and
`scripts/lead_model.py remove-match` deletes one when its offer is published
(#660).

Deals (#809) are time-limited discounts on paid AI subscriptions, coding
agents / IDEs, AI tools & APIs and compute for agents: `deals/<slug>.yaml`
(schema `schemas/deal.schema.json`, rules `schemas/deal.rules.json`,
validated by `scripts/deal_model.py` and `validate_offers.py`). A deal is
never a free offer: it never goes in `offers/` (the offer loader reads every
subfolder there), never counts toward free totals, and is never labelled
free. It needs an `expiry_date` and is hidden at build time the day after
(and, with a future `start_date`, until that day).
Deals render on `/deals.html` and `deals/<slug>.html` and ride in the
separate `deals` section of `index.json` and the llms files. The
`skills/deal-hunter` skill runs only while `scripts/deal_window.py --date
<day>` exits 0 (`config/occasions.yaml`); its PRs pass
`check_scope.py --mode deals`. The only example deal is the test fixture
`tests/fixtures/deals/`; never publish it.

Hackathons (#848) are upcoming AI/ML, LLM/agent and developer-tools events
with prizes or API credits: `hackathons/<slug>.yaml` (schema
`schemas/hackathon.schema.json`, validated by `scripts/hackathon_model.py`
and `validate_offers.py`). A hackathon is never a free offer: it never goes
in `offers/`, renders only on `/hackathons.html`, rides in the separate
`hackathons` section of `index.json` and the llms files, and is hidden at
build time after its `registration_deadline` (else `end_date`). Every fact
(prize lines, existing-work rule, eligibility) is quoted from the event's
own page; anything unstated is `unknown` or `null`. Never register, apply or
RSVP. Test fixtures live only in `tests/fixtures/hackathons/`.

Community offers (#748) are promo codes and giveaways a person shared in a
public post, listed with `listing_type: community` in `offers/` and shown
with the badge "Community · not verified by freetokens". **Only Luong adds
them**: he sends a link, and one small entry PR (offer YAML + detail file +
regenerated `index.json` / llms files) goes through the normal gates. Every
fact is quoted from the post and anything it does not state stays absent;
every entry records `added_by: luong`. The offer-hunter never creates or
edits one, and the daily-offer-check never re-checks one (both scope checks
reject it). They expire at build time like any offer: a giveaway after its
`entries_close` day ends (UTC build clock when the post names no time zone),
a code on its stated expiry or never. Process and fields:
`skills/offer-updater/references/community.md`; schema: docs/schema.md.
