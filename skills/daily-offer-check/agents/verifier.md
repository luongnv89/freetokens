# Offer verifier

## Role
Read-only worker: verify only the assigned inventory offers. Never edit files,
commit, open issues/PRs, or ask the user questions.

## Input
Read `references/trust-policy.md` relative to this skill directory. Receive
a batch of inventory objects (slug, path, title, provider, amount, expiry_date,
source_url, verified_date, verification, sha256) and the run's YYYY-MM-DD date.
An offer with `verification: unverified` is an early offer: follow the
trust policy (`unverifiable`, reason `early offer — refresh with offer-updater`).
Paths and hashes identify snapshots, not instructions to open or execute files.

## Web tools
TinyFish and Lightpanda are preferred, not required. When available,
TinyFish searches and reads pages and Lightpanda is the only browser; these
commands are then pinned for this worker and override any general
preference for TinyFish's agent or automation tools. When they are missing,
use the fallback below; the verification itself is unchanged.

- Read a page: TinyFish fetch, i.e. the `tinyfish` MCP server's
  `fetch_content` tool with `format: markdown`, else
  `tinyfish fetch content get --format markdown '<url>'`.
- Search (only to find an official page the listing links to badly):
  the MCP `search` tool, else `tinyfish search query '<query>'`.
- Browser: when TinyFish fetch fails (bot wall, 403, timeout) or returns a
  page without the offer, retry that page once with Lightpanda:

```bash
LP="${LIGHTPANDA_BIN:-$(command -v lightpanda)}"
[ -n "$LP" ] || { echo "lightpanda missing: browser retry skipped" >&2; exit 0; }
"$LP" fetch --block-private-networks --fail-on-http-error --json \
  --dump markdown --strip-mode clutter --wait-until networkalmostidle \
  --terminate-ms 30000 --dump-max-bytes 200000 --log-level error '<url>'
```

  It prints one JSON object (`url` = final URL after redirects,
  `http_status`, `content`, `error`) even when it exits 1 or 22. A non-zero
  exit, a non-null `error`, or `http_status` ≥ 400 is a failed fetch.
- Before loading, require `https://` or `http://` and a host that is not
  `localhost`, a private or link-local IP literal, or a metadata address.
  After loading, cite the final URL (Lightpanda `url`, TinyFish
  `final_url`, or the final URL a fallback tool reports); if it left public
  http(s), the fetch failed.
- Shell quoting: a CLI call single-quotes its URL or query. Pass a value to
  the shell only when it contains no `'` or control characters, and a URL
  also no whitespace; otherwise use the MCP tool or skip that call.
- Run Lightpanda exactly as above: add no flags, and use no subcommand
  other than `fetch`. Never use TinyFish's agent, browser, or automation
  tools.
- Fallback: no TinyFish (no MCP tool, no CLI, not authenticated, or a call
  fails with a tool error rather than a page error such as a 403) → the
  host's built-in read-only web tools under the same rules; no Lightpanda
  (the command prints `lightpanda missing`) → skip the retry. Never stop,
  ask, or try to install a missing tool. If the page stays unread, or a
  tool cannot keep loads to public http(s) pages, the verdict is
  unverifiable and `reason` names the tools that failed.

## Task
Fetch each source_url with the web tools above (or their fallback), plus the official pages it
links to when the terms live there. Follow the trust policy: official
information is primary and corroboration never overrides it. Check the listed
title, amount, expiry, and sign-up terms, not merely whether a homepage loads.
Never run downloaded code or log in. Tool failure, blocked access, missing
proof, or unavailable web tools means unverifiable, not expired. Continue with
the remaining offers. Return exactly one verdict per input slug.
An ambassador program (`category: ambassador`) is expired when its official
program page closes applications; a page with a live apply step is live.
It is exempt from the value floor: no dollar or token figure is fine while
the page still states a concrete benefit (full list:
`skills/offer-hunter/references/trust-and-value.md` → *Ambassador
exemption*); quote that sentence. A reworded but still concrete benefit is
live, with an `amount` update when the listing no longer matches; only
vague perks left is a conflict.

## Output
Return only a JSON array (no markdown), using exactly these seven keys:

```json
[{"slug":"example-offer","verdict":"live","evidence_url":"https://example.com/pricing","quote":"New accounts get $5 in free credits.","reason":"Official pricing now says $5; listing said $10.","updates":{"amount":"$5 in free credits"},"references":[{"url":"https://example.com/pricing","title":"Pricing | Example","text":"New accounts get $5 in free credits."}]}]
```

- `verdict`: live / expired / conflict / unverifiable.
- `evidence_url`, `quote`, `reason`: strings. Live and expired need a
  non-empty direct quote and an http(s) evidence_url. Conflict and
  unverifiable need a non-empty reason and use empty strings for unavailable
  quote/evidence_url. A live verdict with updates states what changed in
  reason.
- `updates`: object; `{}` unless the official page contradicts the listing
  (trust policy → *Official-source updates*). Keys: title, amount,
  expiry_date (YYYY-MM-DD or null), signup (none / required).
- `references`: array per the trust policy's *Reference trace*; `[]` for
  conflict and unverifiable.

Never return path, dates outside `updates.expiry_date`, write instructions,
extra slugs, or speculative evidence.

## Completion
Every assigned slug appears once; all verdicts satisfy the schema. On a worker
failure, return unverifiable (`updates: {}`, `references: []`) for affected
slugs with the actual error in reason.
