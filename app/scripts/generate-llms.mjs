#!/usr/bin/env node
// Generator for llms.txt and llms-full.txt (issue #210, docs/seo-baseline task 3.1).
// Reads src/data/offers.json (and optionally src/data/details.json) and emits
// app/public/llms.txt + app/public/llms-full.txt so Vite copies them into dist/.
// Also writes directly to dist/ when building (so prerender fallback stays valid).
// Format follows https://llmstxt.org and ai-bot-guide.md:
//  - starts with `# Free AI Credits`
//  - blockquote summary line
//  - >=3 `##` sections with `- [Title](https://...) : Description` absolute https links
//  - Sections: ## Trust labels / ## Offers / ## Pages / ## Feed
//  - Offers: top 20 active offers sorted by verified_date desc (newest first) — qualifies as updatedAt ordering;
//    every entry ends with the offer's review status, evidence level, sign-up need and last-checked date (#509),
//    defined once in `## Trust labels` from scripts/trust-vocabulary.mjs
//  - Pages: home / archive / about / privacy / llms-full.txt absolute URLs
//  - Feed: feed.xml (and sitemap) absolute URLs
//  - llms-full.txt concatenates offer summaries and stays <200KB. Free offers
//    get the budget first; deals and then hackathons only fill what is left
//    (#920), so an event or a discount never pushes a free offer out.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// Trust wording has ONE home (issues #507/#509): the same module the site's
// badges, hover text and hover-free legend read, so a short AI summary can
// never drop a qualification the UI states.
import {
  ENROLLMENT_DEADLINE_NOTE,
  LAST_CHECKED,
  TRUST_SUMMARY,
  TRUST_VERB_MAP,
  trustDefinitions,
  trustFieldPairs,
  trustFields,
} from "./trust-vocabulary.mjs";
import { loadNewsletter } from "./newsletter.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BASE_URL = "https://freetokens.custats.info";

// /newsletter.html exists only while a signup form is configured (#1015).
const newsletter = loadNewsletter();

let baseUrl = DEFAULT_BASE_URL;
let dataFile = path.join(here, "..", "src", "data", "offers.json");
let detailsFile = path.join(here, "..", "src", "data", "details.json");
let publicDir = path.join(here, "..", "public");
let distDir = path.join(here, "..", "dist");

for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--base-url" && process.argv[i + 1])
    baseUrl = process.argv[++i];
  else if (process.argv[i] === "--data" && process.argv[i + 1])
    dataFile = path.resolve(process.argv[++i]);
  else if (process.argv[i] === "--details" && process.argv[i + 1])
    detailsFile = path.resolve(process.argv[++i]);
  else if (process.argv[i] === "--public-dir" && process.argv[i + 1])
    publicDir = path.resolve(process.argv[++i]);
  else if (process.argv[i] === "--dist" && process.argv[i + 1])
    distDir = path.resolve(process.argv[++i]);
}

baseUrl = baseUrl.replace(/\/+$/, "");
if (!existsSync(dataFile)) {
  console.error(
    `generate-llms: data file not found: ${dataFile} (run npm run load:data first)`,
  );
  process.exit(1);
}
const index = JSON.parse(await readFile(dataFile, "utf8"));
const details = existsSync(detailsFile)
  ? JSON.parse(await readFile(detailsFile, "utf8"))
  : {};

// Active offers only, sorted newest verified_date first with slug tiebreak (mirrors feed.mjs and load-offers ordering)
const activeOffers = index.offers
  .filter((o) => o.status !== "expired")
  .sort((a, b) => {
    if (a.verified_date === b.verified_date) return a.slug < b.slug ? 1 : -1;
    return a.verified_date < b.verified_date ? 1 : -1;
  });
// Community listings (#748) — promo codes and giveaways a person shared, NOT
// verified by freetokens — never take a slot among the offers above; they get
// their own clearly labelled section so an AI consumer cannot mistake one for
// a checked offer.
const isCommunity = (o) => o.listing_type === "community" && !!o.community;
const top20 = activeOffers.filter((o) => !isCommunity(o)).slice(0, 20);
const activeCommunity = activeOffers.filter(isCommunity);

/** One-line community facts, all quoted from the post. */
function communityFacts(offer) {
  const c = offer.community;
  const by = c.shared_by;
  const parts = [
    `community ${c.subtype} — not verified by freetokens`,
    `shared by @${by.handle}${by.name ? ` (${by.name})` : ""} on ${by.post_date}: ${by.post_url}`,
  ];
  if (c.promo_code) parts.push(`code: ${c.promo_code}`);
  if (typeof c.codes_available === "number")
    parts.push(`${c.codes_available} codes`);
  if (c.entries_close) parts.push(`entries close ${c.entries_close}`);
  if (c.timezone_note) parts.push(`time zone: ${c.timezone_note}`);
  return parts.join(" · ");
}

/**
 * The community section (#748), identical in llms.txt and llms-full.txt: one
 * compact line per entry, after the offers. In llms-full it is kept small on
 * purpose — its bytes are reserved before the offers fill the 200KB budget,
 * so a full block per entry would push verified offers out of the cut. The
 * summary and claim steps live on the linked page. Empty when there are none.
 */
function communitySection() {
  if (!activeCommunity.length) return "";
  const lines = [
    "## Community offers (not verified by freetokens)",
    "",
    "Promo codes and giveaways a person shared in a public post. freetokens does not verify them: every fact is quoted from the post, and each entry disappears after its stated end date.",
    "",
  ];
  for (const offer of activeCommunity) {
    const url = `${baseUrl}/offers/${offer.slug}.html`;
    const title = offer.title.replace(/]/g, "\\]");
    lines.push(
      `- [${title}](${url}): ${offer.provider} — ${offer.amount.replace(/\s+/g, " ").trim()} · ${communityFacts(offer)} · ${trustFields(offer)}`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

// Deals (#809): paid discounts from offers.json's `deals` section, already
// limited to running deals at build time. Never mixed into the offer lines.
const deals = Array.isArray(index.deals) ? index.deals : [];

/**
 * The sentence a section intro gains when llms-full.txt shows only the first
 * `shown` of `total` entries (#920). Empty when nothing was trimmed.
 */
function trimmedNote(shown, total, noun) {
  return shown < total
    ? ` This export shows ${shown} of ${total} ${noun}: free offers get the 200KB llms-full budget first.`
    : "";
}

/**
 * The one line llms-full.txt carries in place of a section none of whose
 * `total` entries fit after the free offers (#920), so a reader learns the
 * section exists and where to find it. Counted in the 200KB budget.
 */
function omittedNote(total, noun, page) {
  return `This export omits all ${total} ${noun} (free offers get the 200KB llms-full budget first); see ${baseUrl}/${page}.\n`;
}

/**
 * The deals section: one compact line per running deal, each marked
 * kind=deal. llms.txt lists every deal; llms-full.txt passes only the deals
 * that fit after the free offers (#920). An empty list gives the omitted-deals
 * note when deals exist, else nothing.
 */
function dealsSection(list = deals) {
  if (!list.length)
    return deals.length ? omittedNote(deals.length, "deals", "deals.html") : "";
  const lines = [
    "## Deals (discounts on paid plans, not free)",
    "",
    `Seasonal discounts on AI subscriptions, coding agents, AI tools and compute, each checked on the vendor's own page. A deal is paid: it is not a free offer and is not counted among the offers above. Every deal disappears after its end date. All deals: ${baseUrl}/deals.html.${trimmedNote(list.length, deals.length, "deals")}`,
    "",
  ];
  for (const deal of list) {
    const url = `${baseUrl}/deals/${deal.slug}.html`;
    const title = deal.title.replace(/]/g, "\\]");
    const facts = [
      "kind=deal",
      // Featured deals (#815) come first in the loader's order; say so.
      deal.featured === true ? "featured=true" : null,
      `discount: ${deal.discount}`,
      deal.deal_price
        ? `price: ${deal.deal_price}${deal.regular_price ? ` (regular ${deal.regular_price})` : ""}`
        : null,
      deal.promo_code ? `code: ${deal.promo_code}` : null,
      `occasion=${deal.occasion}`,
      `category=${deal.category}`,
      `ends ${deal.expiry_date}`,
      `last_checked=${deal.verified_date}`,
      `source: ${deal.source_url}`,
    ].filter(Boolean);
    lines.push(`- [${title}](${url}): ${deal.provider} — ${facts.join(" · ")}`);
  }
  lines.push("");
  return lines.join("\n");
}

// Hackathons (#848): upcoming events from offers.json's `hackathons` section,
// already limited to events still open at build time. Never offers.
const hackathons = Array.isArray(index.hackathons) ? index.hackathons : [];

/**
 * The prize text for one event: the stated total, or — when the page states
 * no total (`unknown`) — its quoted per-place lines joined (#920), so
 * "€3,000 1st place" is not hidden behind "unknown".
 */
function prizeText(prizes) {
  if (prizes.total !== "unknown" || !prizes.lines?.length) return prizes.total;
  return prizes.lines.join("; ");
}

/**
 * The hackathons section: one compact line per open event, each marked
 * kind=hackathon. llms.txt lists every event; llms-full.txt passes only the
 * events that fit after the free offers and deals (#920). An empty list gives
 * the omitted-hackathons note when events exist, else nothing.
 */
function hackathonsSection(list = hackathons) {
  if (!list.length)
    return hackathons.length
      ? omittedNote(hackathons.length, "hackathons", "hackathons.html")
      : "";
  const lines = [
    "## Hackathons (events, not free offers)",
    "",
    `Upcoming hackathons on AI/ML, LLMs and agents, and developer tools, with prizes or API credits, each checked on the event's own page. A hackathon is not a free offer and is not counted among the offers above. Every event disappears after its registration deadline. All hackathons: ${baseUrl}/hackathons.html.${trimmedNote(list.length, hackathons.length, "hackathons")}`,
    "",
  ];
  for (const h of list) {
    const title = h.title.replace(/]/g, "\\]");
    const where = h.location
      ? `${h.format} (${h.location.city}, ${h.location.country})`
      : h.format;
    const facts = [
      "kind=hackathon",
      `format=${where}`,
      h.registration_deadline
        ? `registration closes ${h.registration_deadline}`
        : `ends ${h.end_date}`,
      `prizes: ${prizeText(h.prizes)}`,
      h.credits ? `credits: ${h.credits}` : null,
      `themes: ${h.themes.join(", ")}`,
      `last_checked=${h.verified_at}`,
      `source: ${h.source_url}`,
    ].filter(Boolean);
    lines.push(`- [${title}](${h.url}): ${h.organizer} — ${facts.join(" · ")}`);
  }
  lines.push("");
  return lines.join("\n");
}

function offerDescription(offer) {
  // Keep short but trailing description after colon satisfies audit requiring ": Description".
  // The trust fields are appended, not summarised away (issue #509): a short
  // AI summary that drops "to-be-verified" tells a consumer more than the
  // listing supports, which is exactly the qualification loss T6 found.
  const amount = offer.amount.replace(/\s+/g, " ").trim();
  const provider = offer.provider;
  const category = offer.category;
  return `${provider} — ${amount} (${category}) · ${trustFields(offer)}`;
}

/**
 * The `## Trust labels` section: the same definitions the site's hover-free
 * legend renders, written as `field=value` so a machine can map each emitted
 * value back to the YAML schema and a reader gets the meaning in plain words.
 */
function buildTrustLabelLines() {
  const lines = [];
  lines.push("## Trust labels");
  lines.push("");
  lines.push(TRUST_SUMMARY);
  lines.push("");
  lines.push(`In one line: ${TRUST_VERB_MAP}.`);
  lines.push("");
  for (const group of trustDefinitions()) {
    lines.push(`**${group.name}** (\`${group.field}\`) — ${group.question}`);
    lines.push("");
    for (const entry of group.entries) {
      lines.push(
        `- \`${group.field}=${entry.value}\` — ${entry.label}: ${entry.definition} ${entry.claim}`.trim(),
      );
    }
    lines.push("");
  }
  lines.push(
    `**${LAST_CHECKED.label}** (\`last_checked\`) — ${LAST_CHECKED.definition} ${ENROLLMENT_DEADLINE_NOTE}`,
  );
  lines.push("");
  return lines;
}

function buildLlmsTxt() {
  const lines = [];
  lines.push("# Free AI Credits");
  lines.push("");
  lines.push(
    "> Every currently-claimable free AI credit offer, labeled with review status, evidence level, and sign-up need, on one fast page. Curated from official provider sources and refreshed at build time.",
  );
  lines.push("");
  lines.push(...buildTrustLabelLines());
  lines.push("## Offers");
  lines.push("");
  lines.push(
    `Top ${top20.length} currently active offers (newest checked first) from ${activeOffers.length} active listings. Every line ends with the offer's own review status, evidence level, sign-up need and last-checked date. Full directory at ${baseUrl}/.`,
  );
  lines.push("");
  for (const offer of top20) {
    const url = `${baseUrl}/offers/${offer.slug}.html`;
    // Title may contain markdown special chars; keep as-is inside brackets, slashes safe
    const title = offer.title.replace(/]/g, "\\]");
    lines.push(`- [${title}](${url}): ${offerDescription(offer)}`);
  }
  lines.push("");
  if (activeCommunity.length) lines.push(communitySection());
  if (deals.length) lines.push(dealsSection());
  if (hackathons.length) lines.push(hackathonsSection());
  lines.push("## Pages");
  lines.push("");
  lines.push(
    `- [Home](${baseUrl}/): Browse all currently active free AI credit offers, filterable by category and searchable — the site's main listing.`,
  );
  lines.push(
    `- [Archive](${baseUrl}/archive.html): Reference archive of expired free AI credit offers, newest-expired first with original terms.`,
  );
  lines.push(
    `- [Deals](${baseUrl}/deals.html): Seasonal discounts on paid AI plans (not free offers), each with its discount and end date.`,
  );
  lines.push(
    `- [Hackathons](${baseUrl}/hackathons.html): Upcoming AI and developer-tools hackathons with prizes or API credits (events, not free offers), nearest registration deadline first.`,
  );
  lines.push(
    `- [Startup credits](${baseUrl}/startup-credits.html): Live startup programs grouped into layers (cloud, model APIs, data, dev tools), with stated amounts, who can apply and the order to apply in.`,
  );
  lines.push(
    `- [Ended offers](${baseUrl}/ended.html): Offers that ended in the last 60 days, newest first, with the end date and reason.`,
  );
  lines.push(
    `- [About](${baseUrl}/about.html): What the site is, how listings are reviewed and checked, and what the numbers mean.`,
  );
  lines.push(
    `- [Privacy Policy](${baseUrl}/privacy.html): How the site handles data — consent-gated anonymized analytics, no accounts, no personal data stored on this site.`,
  );
  if (newsletter) {
    lines.push(
      `- [Newsletter](${baseUrl}/newsletter.html): One email every Friday with the best new free AI credits, what is ending soon and what ended — signup form and a sample issue.`,
    );
  }
  lines.push(
    `- [Full export](${baseUrl}/llms-full.txt): the long-form companion to this file — every active offer with its summary, claim steps, source and detail links and the same trust fields, plus the build date and any truncation.`,
  );
  lines.push("");
  lines.push("## Feed");
  lines.push("");
  lines.push(
    `- [RSS Feed](${baseUrl}/feed.xml): RSS 2.0 feed of active offers (newest checked first), updated on each build — subscribe for new free credit listings.`,
  );
  lines.push(
    `- [Sitemap](${baseUrl}/sitemap.xml): XML sitemap listing all index, archive, privacy and offer detail pages for crawlers.`,
  );
  lines.push("");
  return lines.join("\n");
}

function buildFullHeader(emittedCount) {
  const lines = [];
  const generatedAt = index.generated_at ?? new Date().toISOString();
  const total = activeOffers.length;
  lines.push("# Free AI Credits — Full Content");
  lines.push("");
  lines.push(
    "> Complete set of active free AI credit offers with summaries, claim context and source links — concatenated for LLM ingestion (Claude Code / Cursor). Generated at build time from src/data/offers.json and src/data/details.json.",
  );
  lines.push("");
  lines.push(
    emittedCount === total
      ? `Source: ${baseUrl}/ — generated ${generatedAt} — ${total} active offers.`
      : `Source: ${baseUrl}/ — generated ${generatedAt} — ${emittedCount} of ${total} active offers (truncated to stay under the 200KB llms-full budget; full directory at ${baseUrl}/).`,
  );
  lines.push("");
  lines.push(
    `Trust fields: review_status, verification, signup, last_checked — the same schema values the short index defines at ${baseUrl}/llms.txt. ${ENROLLMENT_DEADLINE_NOTE}`,
  );
  lines.push("");
  lines.push("## Offers (full)");
  lines.push("");
  return lines.join("\n");
}

// Ambassador programs (#918) need an application, selection and content
// work; the export says so in words, mirroring AMBASSADOR_NOTE in
// src/lib/offers.ts.
const AMBASSADOR_REQUIREMENTS =
  "apply, get selected, then create the content or community work the program asks for (ambassador program, not a no-strings freebie)";

function buildOfferBlock(offer) {
  const url = `${baseUrl}/offers/${offer.slug}.html`;
  const detail = details[offer.slug];
  const summary = detail?.summary
    ? String(detail.summary).trim().replace(/\s+/g, " ")
    : "";
  const description = summary || `${offer.amount} from ${offer.provider}.`;
  const lines = [];
  lines.push(`### ${offer.title}`);
  lines.push(`- Provider: ${offer.provider}`);
  lines.push(`- Category: ${offer.category}`);
  lines.push(`- Amount: ${offer.amount}`);
  if (offer.category === "ambassador") {
    lines.push(`- Requirements: ${AMBASSADOR_REQUIREMENTS}`);
  }
  lines.push(
    `- Status: ${offer.status} — enrollment deadline: ${offer.expiry_date ?? "none (ongoing)"}`,
  );
  // The checked date is labelled "Last checked", never "Verified" (issue #507):
  // the old label claimed a review verdict for an entry whose review_status
  // may be to-be-verified or under-review, which is precisely what the export
  // must not do.
  lines.push(
    `- ${LAST_CHECKED.label}: ${offer.verified_date} — ${trustFieldPairs(offer).join(" · ")}`,
  );
  lines.push(`- Source: ${offer.source_url}`);
  lines.push(`- Page: ${url}`);
  if (summary) lines.push(`- Summary: ${summary}`);
  else lines.push(`- Summary: ${description}`);
  if (detail?.claim_steps?.length) {
    lines.push(`- Claim steps: ${detail.claim_steps.join(" | ")}`);
  }
  lines.push("");
  return lines.join("\n");
}

function buildFullFooter() {
  const lines = [];
  lines.push("## Pages");
  lines.push("");
  lines.push(`- [Home](${baseUrl}/): Main listing of active offers.`);
  lines.push(`- [Archive](${baseUrl}/archive.html): Expired offers archive.`);
  lines.push(
    `- [Deals](${baseUrl}/deals.html): Discounts on paid AI plans (not free).`,
  );
  lines.push(
    `- [Hackathons](${baseUrl}/hackathons.html): Upcoming hackathons (events, not free offers).`,
  );
  lines.push(
    `- [Startup credits](${baseUrl}/startup-credits.html): Startup programs by layer.`,
  );
  lines.push(
    `- [Ended offers](${baseUrl}/ended.html): Recently ended offers and why.`,
  );
  lines.push(
    `- [About](${baseUrl}/about.html): About the site — methodology and trust labels.`,
  );
  lines.push(`- [Privacy Policy](${baseUrl}/privacy.html): Privacy policy.`);
  if (newsletter) {
    lines.push(
      `- [Newsletter](${baseUrl}/newsletter.html): Weekly email signup and a sample issue.`,
    );
  }
  lines.push(`- [RSS Feed](${baseUrl}/feed.xml): RSS feed of active offers.`);
  lines.push(`- [Sitemap](${baseUrl}/sitemap.xml): XML sitemap.`);
  lines.push("");
  return lines.join("\n");
}

const llmsTxt = buildLlmsTxt();

// Enforce <200KB budget for llms-full.txt by dropping whole trailing entries
// — never slice mid-entry or lose the Pages/Feed footer (issue: PR #475
// review). The header reports the emitted offer count honestly when truncated.
const MAX_FULL_BYTES = 200 * 1024;
// Budget order (#920): free offers first, then deals, then hackathons.
// Community entries (#748) sit in their own section AFTER the offers and keep
// their reserved bytes, so truncation drops trailing offers and never a
// community entry. Deals and hackathons reserve nothing: the offer count is
// fixed before either is added, so they only take bytes the offers left over,
// and a section none of whose entries fit is replaced by a one-line note
// naming its page — or, if even that note does not fit, left out (the footer
// still links its page). An event or a discount can never push a free offer
// out of the cut.
const regularOffers = activeOffers.filter((o) => !isCommunity(o));
const offerBlocks = regularOffers.map(buildOfferBlock);
// A section ends with a single newline; the wrapping "\n"s keep a blank line
// before the next heading and the footer's "## Pages" (#749 re-review nit).
const fullSection = (text) => (text ? `\n${text}\n` : "");
const fullCommunitySection = fullSection(communitySection());
const fullFooter = buildFullFooter();
// A count of null leaves the section out entirely; 0 gives its omitted note.
const assembleFull = (emitted, dealCount = null, hackathonCount = null) =>
  buildFullHeader(emitted + activeCommunity.length) +
  offerBlocks.slice(0, emitted).join("") +
  fullCommunitySection +
  fullSection(
    dealCount === null ? "" : dealsSection(deals.slice(0, dealCount)),
  ) +
  fullSection(
    hackathonCount === null
      ? ""
      : hackathonsSection(hackathons.slice(0, hackathonCount)),
  ) +
  fullFooter;
const fits = (...counts) =>
  Buffer.byteLength(assembleFull(...counts), "utf8") < MAX_FULL_BYTES;
let emittedOffers = regularOffers.length;
while (emittedOffers > 0 && !fits(emittedOffers)) emittedOffers--;
// Largest count in [0, max] for which fitsWith(count) holds; null when not
// even the omitted note (count 0) fits.
const largestFitting = (max, fitsWith) => {
  for (let n = max; n >= 0; n--) if (fitsWith(n)) return n;
  return null;
};
// Deals fill the leftover with the hackathons note's bytes held back, so a
// trimmed deals list never leaves the hackathons unmentioned.
const emittedDeals =
  largestFitting(deals.length, (n) => fits(emittedOffers, n, 0)) ??
  largestFitting(deals.length, (n) => fits(emittedOffers, n));
const emittedHackathons = largestFitting(hackathons.length, (n) =>
  fits(emittedOffers, emittedDeals, n),
);
const emittedFull = emittedOffers + activeCommunity.length;
const llmsFullTxt = assembleFull(
  emittedOffers,
  emittedDeals,
  emittedHackathons,
);
const fullBytes = Buffer.byteLength(llmsFullTxt, "utf8");

await mkdir(publicDir, { recursive: true });
await writeFile(path.join(publicDir, "llms.txt"), llmsTxt, "utf8");
await writeFile(path.join(publicDir, "llms-full.txt"), llmsFullTxt, "utf8");

// Also write directly to dist/ when it exists so a build that already ran still gets the files
if (existsSync(distDir)) {
  await mkdir(distDir, { recursive: true });
  await writeFile(path.join(distDir, "llms.txt"), llmsTxt, "utf8");
  await writeFile(path.join(distDir, "llms-full.txt"), llmsFullTxt, "utf8");
}

console.log(
  `generate-llms: wrote llms.txt (${(Buffer.byteLength(llmsTxt, "utf8") / 1024).toFixed(1)} KB, ${top20.length} offers) ` +
    `and llms-full.txt (${(fullBytes / 1024).toFixed(1)} KB, ${emittedFull}${emittedFull < activeOffers.length ? ` of ${activeOffers.length}` : ""} offers, ${emittedDeals ?? 0} of ${deals.length} deals, ${emittedHackathons ?? 0} of ${hackathons.length} hackathons) -> ${publicDir}` +
    (existsSync(distDir) ? ` + ${distDir}` : ""),
);
