# Changelog

Notable changes to the Free AI Credits site and build. The site itself is
regenerated on every deploy; entries here cover behavior, not content edits.

## Unreleased

- **Newsletter signup and weekly digest (#1015):** a plain HTML signup form
  on the home page, offer pages, footer and a new `/newsletter.html` with a
  sample issue, posting to the provider set in `config/newsletter.yaml`. The
  form, page, links and CSP / privacy changes appear only once `form_action`
  is filled in. `scripts/weekly_digest.py` writes the Friday draft
  (`digests/<date>.md`): top new offers, ending soon, pulled this week and a
  deals line. It never sends anything.
- **Startup credit stack and ended-offers log (#1016):** two pages built from
  the offers on every rebuild. `/startup-credits.html` ("$XM+ in startup credits
  listed: how to stack them for an AI startup") groups the live startup programs into
  layers (cloud, model APIs, data, dev tools) with the amount quoted from the
  offer, who can apply and the end date; X is the sum of the US dollar credit
  amounts the offers state, rounded down, without matched or paid credit. The
  provider-to-layer map and the per-offer corrections are in
  `config/startup-layers.yaml`. `/ended.html` ("Offers we pulled, and why")
  lists what ended in the last 60 days with the reason recorded in the offer
  file. Both are in the sitemap, `llms.txt` and the Markdown twins; the first
  is in the nav, the second in the footer and the home page's freshness line.
- **Ambassador programs (#918):** a new offer category, `ambassador`, for
  AI companies that give free credits or plans (sometimes plus cash) to
  people who apply, are selected and then create content or community work.
  Each card shows an "Ambassador" tag and the line "Requires an application,
  selection and content work"; the detail page states the requirement in its
  summary rail; the home page gets an Ambassador filter chip
  (`?category=ambassador`); `index.json`, the llms files and the Markdown
  pages carry the category plus a `Requirements:` line. The offer-hunter,
  daily-offer-check and offer-updater skills follow
  `skills/offer-updater/references/ambassador.md`: the source is the
  official program page, the amount quotes only what it gives, and a program
  ends when that page closes applications.
- **llms-full budget order (#920):** free offers get the 200KB
  `llms-full.txt` budget first; deals and then hackathons only fill the bytes
  the offers leave, so a growing events section no longer pushes free offers
  out. A trimmed section says "This export shows N of M …", and a section
  that does not fit is left out (`llms.txt` still lists every deal and
  hackathon, and the footer links both pages). A hackathon whose prize
  `total` is `unknown` now shows its quoted per-place prize lines in the llms
  files instead of "prizes: unknown".
- **Hackathons (#848):** a separate `hackathon` kind for upcoming AI/ML,
  LLM/agent and developer-tools hackathons with prizes or API credits.
  Events are `hackathons/<slug>.yaml` files (schema
  `schemas/hackathon.schema.json`, validated by `scripts/hackathon_model.py`
  and `scripts/validate_offers.py`) with quoted prize lines, the existing-work
  rule and `unknown` / `null` for anything the event page does not state. A
  new Hackathons tab (`/hackathons.html`) lists open events nearest
  registration deadline first, with a "closes in N days" badge counted from
  the build day ("ends in N days" plus "reg. deadline not stated"
  when the page gives only an end date), format chips (`?format=`) and a
  region select (`?region=`); each card has an "Event page →" link out. Hackathons ride in a
  separate `hackathons` section of `index.json` (each entry
  `kind: "hackathon"`) and of `llms.txt` / `llms-full.txt`, never in the
  free-offer counts, listing, search, feed or offer pages, and are dropped
  at build time once registration closes. Seeded with 8 events open on
  2026-12-01, each checked on its own page.
- **Traffic strip (#847):** the header traffic strip no longer shows a
  "today" visit count, and page loads no longer request GoatCounter's
  1-day counter window. The all-time "visits" total and the "this page"
  count are unchanged; the privacy page now describes only those two.
- **Featured deals (#815):** an optional boolean `featured` deal field
  (default `false`; `true` / `false` are accepted, an empty or null value
  means not featured, and anything else is rejected, identically by
  `scripts/deal_model.py` and `app/scripts/load-deals.mjs`). Featured deals
  sort first on `/deals.html`, then the usual soonest-ending order, and show
  a "Featured" label next to the "Deal · not free" badge on their card and
  page. `index.json` carries `featured: true` and the llms files
  `featured=true` on those deals only; free counts are unchanged. The
  CUStats Black Friday deal is featured. The deal-hunter never sets the flag.
- **Deals (#809):** a separate `deal` kind for time-limited DISCOUNTS on
  paid AI subscriptions, coding agents / IDEs, AI tools & APIs and compute
  for agents, kept apart from the free offers. Deals are
  `deals/<slug>.yaml` files (schema `schemas/deal.schema.json`, shared
  rules `schemas/deal.rules.json`, validated by `scripts/deal_model.py` and
  `scripts/validate_offers.py`): `discount`, `occasion` and a required
  `expiry_date`; out-of-scope categories, `amount` / `is_free` keys and any
  free wording are rejected. The site gets a Deals page (`/deals.html`) with
  a "Deal · not free" badge, the discount and end date on every card and an
  occasion filter (`?occasion=`), plus one `deals/<slug>.html` page per
  deal, all in the sitemap. Deals ride in a separate `deals` section of
  `index.json` (each entry `kind: "deal"`) and of `llms.txt` /
  `llms-full.txt`; they never enter the free-offer counts, listing, search,
  feed or offer pages, and are dropped at build time after their end date
  (and before a future `start_date`). Free wording is matched with one
  explicit whitespace class shared by the Python gate and the build, so
  Unicode spaces (`100\u00a0% off`) fail both; `expiry_note` is checked
  too, and a promo code naming the deal free (`FREE50`) is rejected.
  New `config/occasions.yaml` + `scripts/deal_window.py --date YYYY-MM-DD`
  (exit 0 with the open window as JSON, 3 when none), a `deal-hunter` skill,
  and `check_scope.py --mode deals` for deal-hunt PRs. No deals are
  published by this change; the only example deal is a test fixture.

- **Test time-bomb guard (#782):** `test_community_offers.py` no longer
  mixes its fixed 2026-11-20 giveaway dates with the real clock, which had
  failed the required `validate` check and the scheduled deploy since
  2026-11-21, and `app/tests/load-offers.test.mjs` now rebuilds the catalog
  as of the committed `index.json`'s `generated_at` instead of the real
  clock, so an offer expiring after the last regen no longer fails the
  deploy's `npm test`. The `validate` workflow now re-runs the Python and app unit
  suites with the wall clock 400 days ahead via
  `scripts/ci/run-clock-shifted.sh` (a small LD_PRELOAD shim,
  `scripts/ci/clockshift.c`, built with the runner's C compiler), so a test
  that only passes before some date fails in the PR that adds it. The deploy
  and what it publishes are unchanged.

- **Community offers (#748):** a new listing type, `listing_type:
  community`, for promo codes (`community_subtype: promo_code`) and
  giveaways (`giveaway`) that a person shared in a public post. They are not
  verified by freetokens: rows carry a "Community · not verified by
  freetokens" badge, who shared it (handle + post link), the code with a
  Copy code button or "N codes · entries close <date>" plus a "Reply on X"
  link, and "added" instead of "checked"; detail pages add a community panel
  above the claim steps. The toolbar gets "Community only" / "Hide
  community" chips (`?community=only|hide`). Only Luong adds them
  (`added_by: luong`, enforced); the offer-hunter and daily-offer-check
  never create, edit or re-check one. They expire at build time on their
  `entries_close` day or the code's stated expiry. `index.json` gains
  `listing_type` + a nested `community` object on those entries, and the
  llms files list them in their own "not verified" section. First entry: the
  Devin Max giveaway by @ben_ai_eng (10 one-month codes, entries close
  2026-11-20, no time zone given).

- **Unverified leads look like offers (#683):** each lead on
  `/unverified.html` is now an offer-style row (provider and an
  "unconfirmed" badge, title, claimed amount, why it is unverified and how
  many sources, then posted date, "checked <ago>" and a Details link)
  instead of a custom card. Each fresh lead also gets its own prerendered
  page at `unverified/<slug>.html` in the offer detail layout, with a
  "Before you claim" warning where offers have a Claim button, the claim,
  why it is not verified, where it was posted, the official pages checked,
  and "More unverified offers". Lead pages carry plain `WebPage` JSON-LD
  described by the claim, have no markdown copy, and stay out of `offers/`,
  the sitemap, the RSS feed and the llms files; `dist/unverified/` is
  rebuilt on every build so a stale lead leaves no page. An unknown lead
  slug shows "Lead not found".

- **Unverified tab (#660):** a new static page, `/unverified.html`
  ("Unverified" in the nav beside Archive), lists offers the daily
  offer-hunter spotted on X, Reddit or the web but could not confirm on an
  official page — X is sometimes ahead of the official page, and some offers
  never reach it. A lead is listed only for **3 days after its newest dated
  post**; undated leads are never listed. A banner warns that each may be
  inaccurate, never happen, or have ended, and to claim only inside the
  provider's own site. Cards show the provider, "Posted <date>", the claim,
  why it could not be verified, `nofollow ugc` source links, and the hunt's
  "First spotted" / "Last checked" dates, newest post first. Leads live in
  the new `unverified/` folder (schema `schemas/unverified-lead.schema.json`,
  shared safety rules `schemas/unverified-lead.rules.json`, checked by
  `validate_offers.py` and again by the build) and never reach the offer
  list, search, `index.json`, the llms files or offer pages. The
  offer-hunter skill (v1.3.0) writes, refreshes, re-checks and deletes leads
  in its hunt PR (a leads-only PR when only stale leads go) and reports
  `N leads added / M refreshed / K removed`; offer-updater (v2.5.0) deletes
  the lead an offer it publishes replaces. Ships empty: none of the
  2026-11-03 hunt's 11 unverifiable leads had a post from the last 3 days.

- **Full Python unit suite gates every PR (#654):** the required `validate`
  check in `validate.yml` now runs `python3 -m unittest discover -s tests`
  after the offer validator, and `deploy.yml` runs the same command instead
  of the two content-model files pinned in #135. Every `tests/test_*.py`
  module (offer-hunter, daily-offer-check, site-health, SEO audit, skill
  validator, workflow checks, validator) is now gated, and new modules are
  picked up without a workflow edit. The check name is unchanged; it adds
  about 20 s.

- **Agent apply prompt on offer pages (#625):** each live offer page has an
  "Apply with an AI agent" panel. It builds an editable prompt for that offer
  (provider, amount and eligibility, official link, claim steps) that you can
  copy into Claude Code, Codex or any browser-driving agent. The prompt always
  tells the agent to work one step at a time, check each result, and ask
  before any submit, sign-up, payment or sending of details. An optional
  details box (name, email, GitHub, country, organization, role, website,
  notes) fills the prompt in. It is saved only in this browser under
  `ft-profile`, never sent to analytics or any server, included in the local
  data export, and wiped by "clear all". Home rows link to the panel.
- **Home shelves removed; list defaults to "Recently checked":** the
  "Most viewed today", "New this week" and "Always free" strips above the
  toolbar are gone. The list now opens newest `verified_date` first. The
  "Recommended" ranking is still one pick away (`?sort=recommended`), and a
  legacy `?sort=newest` link opens the same default order. The curated
  `config/always-free.yaml` list (#612) is still validated and copied into
  the index as `always_free`, but the home page no longer shows it.
- **Early offers labelled as such (#610):** the `unverified` evidence level
  now reads "early (unconfirmed)" instead of "community-sourced" on rows, the
  detail page, the trust legend, the filter chip and `llms.txt`, and its
  definition says the terms are not yet on the provider's own site. These are
  the X-first offers the offer-updater early lane publishes. Ranking is
  unchanged: an early offer is `to-be-verified`, so it keeps the
  needs-follow-up penalty.
- **Home list ranked by a "Recommended" order by default:** the default
  sort is now one weighted score per offer, with criteria weighted in
  priority order: today's views (scaled against the day's most-viewed
  offer, above the same 3-view floor the "Hot today" badge uses), a big-lab
  provider (Anthropic, OpenAI, xAI, Google, Microsoft/GitHub, Amazon/AWS/Kiro,
  OpenRouter, Meta, Mistral, NVIDIA, DeepSeek), category (coding, then API
  providers, then the rest), how recently the offer was added (fading out
  over 30 days), and a reviewed listing (a `to-be-verified` listing is
  docked). An offer loses 10 points for each better-ranked offer from the
  same provider, so one provider's many free-model listings cannot fill the
  first page.
  The free-text `amount` is still never ranked (#508). The prerender and
  the home ItemList JSON-LD use the same order without view counts; on the
  client, the list re-ranks once today's counts load. The old default is
  still available as **Latest added** (`?sort=added`), and the WebMCP
  `search_offers` tool accepts `added` too. The generated index now carries
  each offer's git `added_date`, which the newness signal reads.

- **Home list paginated, 20 offers per page (#548):** the listing now ships
  in pages of twenty rows with a numbered pager — Previous/Next steps plus
  a steady seven-slot window of page links — under the grid. Pages are real
  `?page=N` URLs, so they are shareable, open in a new tab, and survive the
  browser's back/forward buttons; searching, filtering, sorting and
  clearing all reset to page 1. The prerender ships page 1 only, which
  shrinks `dist/index.html` from ~668 KB to ~95 KB raw (~43 KB to ~13 KB
  gzip) and still gives JS-off visitors the first twenty offers — every
  offer keeps its own detail page in the sitemap. All-time
  view-count lookups now cover just the visible page instead of every row
  at once.

- **Protected-resource metadata declares a non-empty scope list (#544):**
  `/.well-known/oauth-protected-resource` (and its `.json` twin) now ships
  `"scopes_supported": ["read"]` instead of an empty array — some validators
  treat an empty list as a missing member and fail the RFC 9728 document.
  `read` is a capability declaration only: the site still runs no auth server
  and no endpoints are added.

- **OAuth/agent-auth discovery metadata published (#531, #533, #534):**
  `/.well-known/oauth-authorization-server` now serves an RFC 8414
  authorization-server document with the site as its own `issuer`, empty
  `grant_types_supported`/`response_types_supported`, and an `agent_auth`
  block declaring anonymous-only access; `/.well-known/oauth-protected-resource`
  serves the RFC 9728 protected-resource document naming the site as the
  resource and that issuer in `authorization_servers`; and `/auth.md` tells
  agents the catalog needs no registration. The site runs no auth server, so
  the documents honestly declare "no protected resources" — no endpoint URLs
  are fabricated — and both extensionless well-known paths ship identical
  `.json` twins because GitHub Pages serves extensionless files with a generic
  Content-Type.

- **DNS-AID runbook added (#525):** `docs/dns-aid.md` records the exact
  `_index._agents.freetokens.custats.info` HTTPS/SVCB record set, the DNSSEC
  requirement, and the DNS-host move the isitagentready `dnsAid` check needs.
  Publishing the records is owner-side DNS work — no repository change can
  apply it, so the check stays `fail` until the owner runs the runbook and
  re-scans.

- **AI content usage preferences declared as Content Signals (#523):**
  `app/public/robots.txt` now carries
  `Content-Signal: ai-train=no, search=yes, ai-input=no` inside the
  `User-agent: *` group — the Policy A posture expressed in the
  [Content Signals vocabulary](https://datatracker.ietf.org/doc/draft-romm-aipref-contentsignals/)
  so AI-preference parsers (and the isitagentready `contentSignals` check)
  can read it directly. Per-agent group rules are unchanged.

- **Trust legend moved to the bottom of the page as a reference (#518):** the
  "How to read these labels" block no longer sits above the offer list on home
  or between the summary and the claim steps on an offer page; it renders as a
  reference block at the bottom of both pages. No wording changed.

- **Performance baseline recorded (#505):** cold-load and search-interaction lab
  traces were captured for the home and detail surfaces on the local production
  build (headless Chromium 151, cold cache, 1440×900, no throttling), covering
  transfer size, main-thread work, LCP, CLS and interaction timing, plus a
  deployed `curl` size probe. Response size and client work are bounded on the
  sampled surfaces; the only structural candidate — 401 view-count requests on
  home (two per rendered row, all 199 rows) — is recorded as unproven pending a
  throttled run. Field Core
  Web Vitals are unavailable and retained as an explicit gap; no performance
  score is assigned. See
  [docs/qa/issue-505-performance-baseline.md](docs/qa/issue-505-performance-baseline.md).

- **Trust language made consistent across UI, structured data and exports
  (#507):** review status and evidence level are now one documented vocabulary
  with a single source of truth (`app/scripts/trust-vocabulary.mjs`, mirrored
  in [docs/schema.md](docs/schema.md#trust-vocabulary-verification-and-review_status)).
  The home and detail pages carry a hover-free "How to read these labels"
  legend, so the meanings no longer live only in `title` attributes; it spells
  out the reviewed + corroborated combination and states per value whether a
  claim attempt is attested. Evidence-level labels became "corroborated" /
  "community-sourced" so no row shows "verified" beside "unverified" from two
  different axes. The deployed CollectionPage metadata no longer calls the
  mixed directory "verified", and the full export labels the checked date
  "Last checked" instead of "Verified". No underlying
  date/status/evidence/signup value changed.

- **Trust qualifications preserved in the short AI summaries (#509):**
  every `llms.txt` offer line now ends with the offer's own `review_status`,
  `verification`, `signup` and `last_checked` values, so a caution such as
  Z.ai Startups' `to-be-verified` survives the short summary instead of
  appearing only in the full export. Both files define the four fields in a
  `## Trust labels` section, `llms.txt` links the long-form
  `llms-full.txt`, and both state that an expiry date is an enrollment
  deadline rather than a credit-validity period. `llms-full.txt` keeps its
  build date and its whole-entry truncation.

- **Cross-unit "Largest amount" sort removed (#508):** the allowance sort
  compared the first number in each free-text `amount` string across dollars,
  tokens, credits, characters, minutes and durations, presenting unrelated
  units as comparable cash amounts. The sort control now offers only the two
  orderings backed by a real comparable value — Recently checked and Expiring
  soon — and a legacy `?sort=amount` URL or stored preference degrades to the
  default order instead of ranking mixed units.

- **Crawler access evidence recorded (#506):** the sampled home and detail URLs
  were probed by unauthenticated HTTP GET and their served policy artifacts
  (`robots.txt`, `sitemap.xml`, `llms.txt`) captured with agent, date, response
  and rendering signals. Real search/retrieval crawler **delivery** is recorded
  as not-tested: no authorized engine inspection and no owner-side request logs
  were available, and ordinary `200` + `robots.txt` `Allow` are not delivery
  evidence. Crawl policy, authentication and consent rules are unchanged. See
  [docs/qa/issue-506-crawler-access-verification.md](docs/qa/issue-506-crawler-access-verification.md).

- **320px WebKit layout and keyboard filters (#254):** At 320px, category
  chips, offer badges, the privacy file-input control, and the offer-detail
  facts table no longer force horizontal scroll (Safari/WebKit). Category
  chips activate on Enter/Space so the filter toolbar is keyboard-usable.
  Consent still waits until the banner is actually shown before decline.

- **Visit counts highlighted, dual tracking unblocked (#250):** GoatCounter
  `count.js` is allowed via `gc.zgo.at` in CSP (alongside GA4). The footer
  on every page shows an all-time visit total as a number-first chip, with
  today / 90-day chips when those windows parse. Each offer list row and
  detail page shows that path's GoatCounter view count the same way.

- **Personal-state export/import (#141):** `/privacy` now names every
  localStorage key the app owns (`ft_ga_consent`, `ft-saved`, `ft-dismissed`,
  `ft-prefs`, `ft-claim-<slug>`) and hosts client-side controls to download
  all of it as a versioned JSON backup, restore that backup on any browser
  (strictly validated, size-capped, all-or-nothing), and clear every key in
  one click. Nothing stored locally is ever transmitted.

- **Python builder decommissioned (#139):** one stable week after the v3.0
  cutover (#138), `scripts/build.py`, its committed HTML output
  (`site/*.html`, `site/offers/`, `site/feed.xml`), and the legacy assets
  are removed from the tree. The frozen parser/validator core lives on as
  `scripts/offer_model.py`; `scripts/validate_offers.py` and the content-model
  tests remain the CI gate unchanged. The old builder stays recoverable from
  git history — to restore it plus the legacy output:

  ```bash
  git checkout 6aec62a -- scripts/build.py site/
  ```

## seo/v1.0 — 2026-08-30

SEO uplift ships to production (epic #197, Pre + P0–P2). Full regression:
re-run audit on `dist/`, Lighthouse on 4 routes, crawl-depth check, feed
validation, GA4 DebugView — see `docs/seo-runbook.md` and
`docs/seo-baseline-2026-08-29.md`. Deploy artifact is the artifact; annotated
tag `seo/v1.0` is pushed on green `main` after merge and published as the
GitHub Release for this section (tag creation is post-merge, documented here).

- **Baseline frozen & AI-bot policy A (#197):** `docs/seo-baseline-2026-08-29.md`
  captures the 2026-08-29 `app/dist/*.html` audit (11 criticals) and Policy A
  — search + user-requested retrieval allowed, training crawlers blocked —
  which drives the `robots.txt` directives
  ([#222](https://github.com/luongnv89/freetokens/pull/222)).
- **Self-referencing canonical on every prerendered page:** `app/scripts/prerender.mjs`
  emits exactly one `<link rel="canonical">` per document via `DEFAULT_BASE_URL`
  ([#223](https://github.com/luongnv89/freetokens/pull/223)).
- **Open Graph & Twitter Cards via prerender:** `renderSocialMetadata()`
  injects `og:title/description/url/type/image/site_name` + `twitter:card/title/description/image`
  with `og:image` → `logo-mark.svg` absolute
  ([#224](https://github.com/luongnv89/freetokens/pull/224)).
- **Exactly one H1 on home:** home heading hardened, verified by `routes.test.mjs`
  ([#225](https://github.com/luongnv89/freetokens/pull/225)).
- **Shell head hardening:** `app/index.html` fallback + no duplicate meta guard
  ([#226](https://github.com/luongnv89/freetokens/pull/226)).
- **POC exit-gate audit (#203):** `dist/*.html`-filtered re-audit at `94b5aec`
  records 0 missing canonical/viewport/lang, 1 canonical + 1 `og:title` per page,
  `feed.xml` valid with 38 items
  ([#227](https://github.com/luongnv89/freetokens/pull/227)).
- **Sitemap at build time (#205):** `app/scripts/sitemap.mjs` + `prerender.mjs`
  postbuild emits `sitemap.xml` covering `/`, `/archive.html`, `/privacy.html`,
  `feed.xml` and all `offers/*.html` with `lastmod` clamped to today; audit
  "No sitemap.xml" cleared
  ([#229](https://github.com/luongnv89/freetokens/pull/229)).
- **Robots crawl policy (#206):** `app/public/robots.txt` — `Allow: /` + `Sitemap:` + Policy A
  allow/block lists (`GPTBot`, `ClaudeBot`, `Google-Extended`, `CCBot`, `Bytespider`
  blocked; `Googlebot`, `Bingbot`, `DuckDuckBot`, `OAI-SearchBot`, `PerplexityBot` allowed;
  `ChatGPT-User`/`Claude-User` allowed)
  ([#231](https://github.com/luongnv89/freetokens/pull/231)).
- **BreadcrumbList JSON-LD + visible trail (#208):** `Breadcrumbs.tsx` shares
  `buildBreadcrumbItems()` between DOM trail and `BreadcrumbList` JSON-LD (escaped via
  `safeJsonLd()`); home has no breadcrumbs, `/archive`/`/privacy` → `Offers → …`,
  `/offers/<slug>` → `Offers → <title>`
  ([#233](https://github.com/luongnv89/freetokens/pull/233)).
- **CI SEO head guard (#209):** `app/tests/routes.test.mjs` + `app/tests/check-seo.mjs`
  enforce exactly one canonical/OG/description per route and build `dist` before `checkDist`
  ([#235](https://github.com/luongnv89/freetokens/pull/235) staged).
- **Internal-link & crawl-depth hardening (#211):** every offer reachable within ≤3
  hops from `/`; link graph validated
  ([#237](https://github.com/luongnv89/freetokens/pull/237)).
- **llms.txt + llms-full.txt (#210):** `app/scripts/generate-llms.mjs` emits AI-readable
  feeds (staged)
  ([#236](https://github.com/luongnv89/freetokens/pull/236) staged;
  live at `/llms.txt` / `/llms-full.txt` once merged).
- **Security headers, verification, and quality follow-ups** staged for the same
  tag train: `llms.txt` follow-on, OG raster (#213
  [#239](https://github.com/luongnv89/freetokens/pull/239)), Search Console token
  [#242](https://github.com/luongnv89/freetokens/pull/242), GA4 instrumentation
  [#243](https://github.com/luongnv89/freetokens/pull/243), CSP/headers
  [#244](https://github.com/luongnv89/freetokens/pull/244), alerting
  [#245](https://github.com/luongnv89/freetokens/pull/245), CLS/alt
  [#238](https://github.com/luongnv89/freetokens/pull/238), CWV
  [#240](https://github.com/luongnv89/freetokens/pull/240), audit-noise
  [#241](https://github.com/luongnv89/freetokens/pull/241), and runbook
  [#246](https://github.com/luongnv89/freetokens/pull/246) — all land before or
  with the `seo/v1.0` tag.

## v3.0 — 2026-08-25

The React + Vite rebuild ships to production (#114).

- **Deploy cutover (#138):** `deploy.yml` now publishes the Vite build
  (`app/dist`, prerendered for every route) instead of the Python-built
  `site/`. The Python content-model gate (schema validation +
  `test_validate_offers.py` / `test_skill_validator.py`) stays as the first
  CI gate. Live-site continuity preserved at the same URLs: GoatCounter keeps
  counting on the same paths and GA4 page paths are unchanged; returning
  visitors keep their `ft_ga_consent` decision and `ft-claim-<slug>`
  checklist progress via the legacy-compatible personal-state layer.
  Rollback is one revert: restore this workflow commit and the previous
  deploy republishes the Python-built site (`scripts/build.py` remains in
  tree until #139).
- **CI reworked for the Node build (#136):** `validate.yml` runs the offer
  validation and Node gates on pushes touching `offers/**`, while its
  unfiltered pull-request trigger keeps the required `validate` check
  reportable for every PR. The workflow runs `npm ci`, Vitest unit suites,
  the Vite production build, and the Playwright e2e suite (all three
  browsers). `deploy.yml` additionally builds with Vite (same optional
  `GA_MEASUREMENT_ID` / `GOATCOUNTER_SITE_URL` plumbing; unset keeps
  analytics disabled) while still publishing the Python-built artifact until
  the #138 cutover.

- **Python HTML test suite retired (#135):** `tests/test_build.py` and its
  `tests/app_js_harness.js` Node VM harness are deleted — every behaviour was
  mapped by `docs/qa/coverage-mapping.md` (#133) to Vitest/RTL, Playwright
  (#134), retained Python, or an explicit drop. CI keeps Python solely for the
  content-model gate (`test_validate_offers.py` + `test_skill_validator.py`,
  invoked explicitly instead of `unittest discover`) and now also runs the
  Node unit suites via SHA-pinned `actions/setup-node`.

- **Coverage mapping of the Python builder suite (#133):** `docs/qa/coverage-mapping.md`
  accounts for all 41 `tests/test_build.py` classes — Vitest/RTL, Playwright
  (#134), retained Python, or dropped with a reason. Gap-fills: tag-hue
  distinctness rules (family uniqueness + deliberate claim-strength repeats)
  and masthead live/ongoing/hand-verified counters.

- **Playwright e2e suite against prerendered dist (#134):** keyboard path,
  320px overflow, JS-disabled prerender, consent-decline GA4 intercept,
  Chromium/Firefox/WebKit headless.

- **Offer detail pages, claim checklist, and social proof land in React (#128):**
  every offer has `/offers/<slug>.html`. When `offers/details/<slug>.json`
  exists the page renders summary, claim steps, and social-proof cards of
  type `x` / `reddit` / `screenshot` / `link`; without a sidecar the hero
  card still renders with fallback steps. Claim checkboxes persist under
  `ft-claim-<slug>` (including live-site legacy arrays). Copy-to-clipboard
  uses the modern API with an `execCommand` fallback and a live-region
  confirm. Detail HTML carries per-offer title, 160-char meta description,
  and `rel=canonical`. Copy-only share — no `offer_share` tracking.

- **Expired-offer archive lands in React (#129):** `/archive` lists every
  `expired` offer newest-expiry-first with a text+ARIA "Expired" badge,
  provider, amount, original expiry, category, and outbound link. Tags on
  archive rows are links to the pre-filtered home listing (`?category=` /
  `?verification=` / `?signup=`). Zero expired offers render a friendly
  empty state; the page is reachable from the footer and the home empty
  state, and the card grid collapses at 320 px without overflow.

- **Privacy policy, footer, favicon, and brand assets land in React (#132):**
  `/privacy` describes the shipped React behaviour — `query_length`-only
  search, cookieless consent-gated GoatCounter with exclusive-end windows and
  ~4h CDN lag, and GA4 after grant with `anonymize_ip`. The footer links the
  policy on every route; `#106` logo variants ship from `assets/logo` into
  `app/public` (favicon 16, mark 64, apple-touch 512); every route has a
  `<main>` landmark plus title and meta description.
- **Text search and sort land in React with privacy-safe analytics (#127):**
  `?q=` and `?sort=` round-trip AND-combined with category / verification /
  signup, debounce is 120 ms, and `search` events carry `query_length` only
  (never the raw query). HomePage is the sole owner of `search` / `sort_use`;
  `bindToolbarListeners` no longer attaches `#ft-search` / `#ft-sort`.
  Null-expiry offers sort last under expiring.
- **Consent-gated GA4 and the live traffic strip land in React (#131):** the
  Python analytics runtime is ported as typed modules — grant-only `gtag.js`
  (never Advanced Consent Mode), `ft_ga_consent` via the existing
  personal-state layer, a non-modal `#ft-consent-banner` with shadcn Button,
  GoatCounter windows that end tomorrow (#102), and delegated `offer_click`
  with 1000 ms dedupe. Search events still carry `query_length` only.
- **Home listing composes on shadcn Badge and Button:** honesty tags, toolbar
  chips, and the filter-empty reset go through the primitives' `unstyled`
  variant (`data-slot` only, no default chrome). Ranked mono rows stay
  visually pinned to python-parity.css.
- **Tag glyphs now come from lucide-react:** the eleven hand-authored SVG
  paths behind the honesty-tag glyphs are generated from lucide icon node
  data (`app/scripts/gen-tag-icons.mjs`, rerun via `npm run gen:tag-icons`),
  with a committed mapping table recording each tag's lucide icon and any
  shape difference (the `unverified` ring loses its dash pattern). The
  single per-page sprite stays: glyphs still ship once per page and each of
  the ~120 tag sites keeps its one short `<use>` reference, so the home
  listing's icon payload drops from ~1,630 to 1,230 bytes instead of
  regrowing the +70 KB that motivated the sprite. No lucide runtime reaches
  the JS bundle. Every glyph remains `aria-hidden`, with the tag's word
  carrying the accessible name.
- **shadcn/ui is initialised on the Task 2.2 tokens:** `components.json`,
  `cn()`, `@` alias, and the first primitives (`button`, `badge`) land in
  `app/src/components/ui/`. A semantic-variable bridge in
  `app/src/styles/tokens.css` points every shadcn color variable at an
  existing design token — ink, paper, muted, accent, and the tag hues — so
  no shadcn default palette can leak into the page (enforced by tests).
  The listing's parity-pinned markup is untouched; primitives serve new
  surfaces as they arrive in later sprint tasks.
- **Every tag is a colour, a glyph, and a filter:** the three tag families
  on each row (category, verification level, sign-up need) used to render as
  one undifferentiated gray pill. Each tag value now carries its own hue and
  its own glyph, and each is a real control: clicking one narrows the listing
  to it, clicking it again clears it. Verification and sign-up join category
  as filter dimensions (`?verification=`, `?signup=`), AND-combined with the
  category chips and the search box, all shareable and back-button-safe.
  The status line names what is filtering and a "Clear all filters" control
  appears alongside it, so a filter applied from a row far down the page is
  always undoable without scrolling back. Toolbar chips pick up the same
  glyphs and hues, so the two controls read as one mechanism. On /archive and
  the offer detail pages — which ship no filter runtime — tags are links to
  the pre-filtered home listing rather than dead buttons. Colour never
  carries meaning alone: every tag keeps its spelled-out word, its glyph, and
  its explanatory tooltip, and all eleven hues clear WCAG AA both as text at
  rest and under white text when filled (enforced by tests). Glyphs ship as a
  single per-page SVG sprite; inlining them at each of ~120 tag sites cost
  +70 KB of HTML for no visual difference. Keyboard focus survives a filter:
  applying one no longer re-appends every row (which detached — and so
  blurred — the tag the user had just activated), and the two controls that
  hide themselves the moment they do their job, "Clear all filters" and the
  empty-state reset, hand focus to the search box before they go instead of
  dropping it to the top of the page. Tags rendered as links on /archive and
  the detail pages get the same touch-target minimum the listing's buttons
  already had. Each name in the status line is now the control that
  removes just that filter, so one dimension can be dropped without wiping
  the other two and the search box. Toolbar chips wear their hue at rest
  rather than only when hovered, matching the row tags they mirror, and both
  list pages ship a bypass link past the tag-heavy list. The `social_proof`
  hue was black — identical to body ink and to the fallback an unknown tag
  value gets — and is now navy, so a missing hue token can no longer pass for
  a real tag.
- **Claim runbook on offer detail pages:** the detail page is redesigned
  around the task — hero amount with a mono status line, cheatsheet-style
  section labels, and "How to claim" rendered as a checkable step-by-step
  guide (numbered boxes on a hairline rail, strike-through on completed
  steps) with a live progress readout. Steps are real checkboxes, so
  ticking works with JS off; a small inline script adds the progress bar
  and persists check state per offer in localStorage (device-only, no
  tracking). The claim CTA now sits directly after the checklist.
- **GDPR cookie consent for everyone (#72):** the consent banner now shows
  to all first-time visitors (the EU-timezone heuristic is gone), tracking
  stays completely off until an explicit allow, and a persistent footer
  "Cookie settings" control re-opens the banner on any page so the choice
  can be changed at any time. The GoatCounter counting beacon is
  consent-gated too: it loads only after a grant, never before.
- **Share bar on offer detail pages (#71):** every offer page ships
  LinkedIn, X, Facebook, and email share links pre-filled with the offer's
  absolute URL plus a copy-link button with visible confirmation. Share
  actions emit an `offer_share` event (offer id + channel) through the
  consent-gated analytics bus — sharing works even when tracking is
  declined.
- **Default order latest-added first (#70):** the home offers list now
  defaults to newest-verified-first (verified_date doubles as the add
  stamp), so returning visitors see fresh offers without touching the sort
  control. Explicit `?sort=` choices still override; ties stay
  slug-stable.

## v2.0 — 2026-08-22

Archive, RSS, distribution groundwork (#25–#30).

- **Retain-and-flag expiry (#25):** expired offers are no longer dropped at
  build time; every entry in `index.json` carries a build-time
  `"status": "active" | "expired"`. The home list still shows only active
  offers.
- **Offer archive (#26):** new `archive.html` listing all expired offers,
  newest expiration first, each with an explicit text "Expired" badge,
  original terms, and source link; linked from every footer and the home
  empty state.
- **RSS feed (#27):** valid RSS 2.0 `feed.xml` generated per build over all
  active offers, with absolute anchor links (`#offer-<slug>`), RFC-2822
  `pubDate`s, autodiscovery `<link>` in every page head, and a footer link;
  `--base-url` flag for non-default origins.
- **Provider outreach kit (#28):** `docs/outreach-kit.md` — GA4 export →
  per-provider summary steps, attribution-backed pitch template, worked
  examples, live tracking log.
- **Newsletter gate recorded (#29):** `docs/decisions/newsletter-go-no-go.md`
  verdict NO-GO (measurement window immature); F13 explicitly not built;
  re-evaluation due on/after 2026-09-05.
- Deploy workflow also runs on pushed `v*` tags (#30).

## v1.1 — 2026-08-22

Agent skill & content growth (#20–#24).

- `offer-updater` file-based agent skill with web verification and a
  curator-confirmation commit gate.
- Sort options (`newest` / `expiring soon` / `amount`) driven by `?sort=`.
- Catalog grown to 21 hand-verified offers by dogfooding `offer-updater`.
- Distribution kit shipped: copy, targets, outreach log
  (`docs/outreach-log.md`); measurement window opened.

## v1.0 — 2026-08-21

First public release (#1–#19).

- Static generator: stdlib-only Python build with JSON-Schema offer
  validation in CI and SHA-pinned GitHub Pages deploys.
- Offer cards with detail dialogs (summary, how-to-claim, social proof).
- Client-side category filter, debounced text search, shareable URL state,
  sort options groundwork.
- Consent-gated GA4 with IP anonymization, EU consent banner, length-only
  search events, and per-offer `offer_click` attribution.
- Privacy policy page; launch checklist executed.
