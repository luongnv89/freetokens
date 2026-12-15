# Ambassador programs (`category: ambassador`) — #918

An **ambassador program** gives free credits or a free plan (sometimes plus
cash: bonuses, bounties, affiliate commission) to people who **apply, are
selected, and then create content or community work** for the company:
posts, demos, tutorials, repos, meetups, events. It is a real way to get free
tokens, but never a no-strings freebie, so the site labels it
**Ambassador** and every card and detail page states that an application,
selection and content work are required.

The offer-updater, offer-hunter and daily-offer-check all follow this page.

## What counts

All of these, stated on the company's own page:

1. **Free value to members** — credits, a plan, or both (cash alone is not a
   free-AI-credit offer).
2. **An application with selection** — "apply", "we review every
   application", "if selected", "approval required", an interview, a cohort.
3. **Content or community work in return** — a monthly contribution,
   tutorials, posts, demos, hosting events, tagging the company.

Any name works: ambassadors, fellows, creator partnership, champions. A
program anyone can join without selection is a normal offer in its usual
category. A program for students, startups or open source maintainers keeps
`student` / `startup_program` / `oss_program`; `ambassador` is for programs
whose price is the content work.

## Verification

- `source_url` is the **official program page on the company's own domain**
  (docs subdomains count). A third-party form (Typeform, Tally) linked from
  that page may be the apply step, never the source. Posts, threads and
  aggregators are corroboration only; they go in `social_proof`.
- `amount` states what the page says members get, quoted: credits (with the
  figure when the page gives one), plan, cash. Leave out every benefit the
  page does not state, even when a post claims it. When the value varies by
  tier, say which tier a new member gets.
- **Value floor exemption (#928).** Ambassador programs are exempt from the
  offer-hunter's value floor ($5 or 100,000 tokens per month-equivalent) and
  from any floor in the daily check, when the official page states a
  **concrete benefit** — credits, tokens, a plan, API access, a stipend —
  quoted verbatim, even with no dollar or token figure. Vague text such as
  "perks" or "rewards" is not a benefit: such a program is not published.
  The hunter records the quote in `value.benefit`
  (`skills/offer-hunter/references/trust-and-value.md` → *Ambassador
  exemption*).
- `signup: required`. `expiry_date` is the stated application deadline, or
  `null` for rolling applications.
- The YAML header quotes the page sentences behind each benefit and the
  application/selection requirement.
- The detail file's `claim_steps` say: apply on the official page, get
  selected, then deliver the content or community work the program asks for
  (quote the obligation, e.g. "one public contribution every 30 days").

## When it ends

The program counts as **ended when its official page closes applications**:
it says applications are closed or paused, the cohort is full, or the apply
form is gone and the page says why. That is `expired` (daily check) or a
reason not to publish (hunter, updater). A page that still describes the
program with a live apply step is `live`. A bot wall, 404 or timeout alone is
`unverifiable`, never `expired` (`skills/daily-offer-check/references/trust-policy.md`).
