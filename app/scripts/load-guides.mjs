// Guide pages data (#1016): the startup credit stack (/startup-credits.html)
// and the ended-offers log (/ended.html). Both are computed from the generated
// index, the detail files and config/startup-layers.yaml on the BUILD clock
// (ADR 0001) and written to their own src/data/guides.json, so index.json and
// the catalog every page fetches stay exactly as they were.
//
// Nothing here estimates or invents: an amount counts only when the offer
// states a US dollar credit figure, and an end reason is quoted from the
// offer's own YAML evidence comment or falls back to a neutral sentence.

import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

export const LAYER_IDS = ["cloud", "models", "data", "tools"];
const LIST_SECTIONS = [...LAYER_IDS, "ambassadors", "exclude", "gated", "open"];
// Sections of `slug: dollars` lines instead of `- item` lines.
const USD_SECTIONS = ["counted_usd", "open_tier_usd"];
const SECTIONS = [...LIST_SECTIONS, ...USD_SECTIONS];
/** Layer of a live program whose provider the config does not list yet. */
export const OTHER_LAYER = "other";

export const ENDED_WINDOW_DAYS = 60;
export const PULLED_WINDOW_DAYS = 30;

export const REASON_FALLBACK = "Ended (checked on the official page)";
export const REASON_LISTED_DATE = "Reached the end date listed on the offer";
export const REASON_COMMUNITY =
  "Ended (community offer, not checked by freetokens)";
const REASON_MAX_CHARS = 320;
const ELIGIBILITY_MAX_CHARS = 240;

/** Where the layer map lives: config/, beside offers/. */
export function defaultLayersPath(offersDir) {
  return path.join(offersDir, "..", "config", "startup-layers.yaml");
}

/**
 * Parse the `section:` + `- item` lists and the `slug: dollars` sections;
 * anything else fails the build.
 */
export function parseLayersText(text, filename) {
  const config = Object.fromEntries([
    ...LIST_SECTIONS.map((s) => [s, []]),
    ...USD_SECTIONS.map((s) => [s, {}]),
  ]);
  const seen = new Set();
  let section = null;
  text.split(/\r?\n/).forEach((line, i) => {
    const stripped = line.replace(/(^|\s)#.*$/, "").trim();
    if (!stripped) return;
    if (USD_SECTIONS.includes(section) && /^\s/.test(line)) {
      const entry = /^([a-z0-9-]+):\s*([1-9]\d*)$/.exec(stripped);
      if (!entry) {
        throw new Error(
          `${filename}:${i + 1}: expected "slug: whole US dollars" in ${section}, got ${JSON.stringify(stripped)}`,
        );
      }
      if (entry[1] in config[section]) {
        throw new Error(
          `${filename}:${i + 1}: ${JSON.stringify(entry[1])} is listed twice`,
        );
      }
      config[section][entry[1]] = Number(entry[2]);
      return;
    }
    const item = /^-\s+(.+)$/.exec(stripped);
    if (!item) {
      const name = stripped.replace(/:$/, "");
      if (!stripped.endsWith(":") || !SECTIONS.includes(name)) {
        throw new Error(
          `${filename}:${i + 1}: expected one of ${SECTIONS.join("|")} followed by ":", got ${JSON.stringify(stripped)}`,
        );
      }
      section = name;
      return;
    }
    if (!section || USD_SECTIONS.includes(section)) {
      throw new Error(`${filename}:${i + 1}: item outside a section`);
    }
    if (seen.has(item[1])) {
      throw new Error(
        `${filename}:${i + 1}: ${JSON.stringify(item[1])} is listed twice`,
      );
    }
    seen.add(item[1]);
    config[section].push(item[1]);
  });
  return config;
}

export async function loadLayers(filePath) {
  const text = existsSync(filePath) ? await readFile(filePath, "utf8") : "";
  return parseLayersText(text, filePath);
}

function clip(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, max).replace(/\s+\S*$/, "")}…`;
}

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/* ------------------------------ startup stack --------------------------- */

const MONEY_RE =
  /(?:\bUSD\s*|\bUS\$\s*|(?<![A-Za-z])\$\s*)(\d[\d,]*(?:\.\d+)?)\s*([KkMm])?(?![A-Za-z\d])/g;
// Dollar figures that are not free credit: funding and revenue limits, plan
// prices, advertised "value", and credit that has to be bought or matched.
const NOT_CREDIT_RE =
  /\b(?:raised|(?:in|VC|venture|total|outside)\s+funding|revenue|savings|value|valued|spend|commit|match\w*|top-up|bonus|discounts?|advertis\w+|overage|listed at)\b/i;
const CREDIT_RE = /\b(?:credits?|grants?|coupons?|vouchers?)\b/i;

/**
 * The largest US dollar credit figure an `amount` states, or null. The text is
 * read clause by clause: a figure counts when its clause talks about credits
 * (or says "up to $N") and nothing in the clause marks it as something else.
 * Other currencies are never converted, and per-month figures are taken as
 * stated, never multiplied out.
 */
export function statedCreditUsd(amount) {
  // Parentheses are read on their own, so "$2,000 in X (routing) credits"
  // stays one clause.
  const texts = [
    amount.replace(/\([^)]*\)/g, " "),
    ...[...amount.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]),
  ];
  let best = null;
  for (const part of texts.flatMap((t) => t.split(/[;:—]|\s\+\s|\splus\s/))) {
    let skipped = false;
    for (const clause of part.split(/,\s/)) {
      const credit = CREDIT_RE.test(clause);
      // "… matched in credits, up to $30,000": the bare cap belongs to the
      // clause before it, so it is skipped along with that clause.
      if (NOT_CREDIT_RE.test(clause) || (skipped && !credit)) {
        skipped = true;
        continue;
      }
      skipped = false;
      for (const m of clause.matchAll(MONEY_RE)) {
        const upTo = /\bup to\s*$/i.test(clause.slice(0, m.index));
        if (!upTo && !credit) continue;
        const scale = { k: 1e3, m: 1e6 }[(m[2] ?? "").toLowerCase()] ?? 1;
        const usd = Math.round(Number(m[1].replaceAll(",", "")) * scale);
        if (usd > 0 && (best === null || usd > best)) best = usd;
      }
    }
  }
  return best;
}

/** True when the offer says it takes no new applications right now. */
export function isPaused(amount) {
  return /\bno new applications\b|\bapplications (?:are )?paused\b/i.test(amount);
}

const ELIGIBILITY_LEAD_RE =
  /^(?:Check|Confirm)\s+(?:the\s+)?(?:eligibility|fit|that you qualify):\s*/i;
// Later "Check …" steps are about balances and settings, so only the first
// step counts unless a step names eligibility itself.
const FIRST_STEP_RE = /^(?:(?:Check|Confirm)\s|Be an?\s)/;
const ELIGIBILITY_STEP_RE = /^(?:Check|Confirm)\s[^:.]{0,40}(?:eligibility:|qualify:|fit:)/i;
const ELIGIBILITY_SENTENCE_RE =
  /^(?:To qualify|Eligib|Applicants must|Applicants are|Open to|It is (?:for|open)|Startups at any stage)|\bmust (?:be|have|not have)\b|\bnot eligible\b/;

/**
 * Who can apply, in the offer's own checked words: the eligibility claim step,
 * else the summary sentence that states it, else null (the page then points
 * at the offer page).
 */
export function eligibilityGist(detail) {
  const steps = detail?.claim_steps ?? [];
  const step =
    steps.find((s) => ELIGIBILITY_STEP_RE.test(s)) ??
    steps.slice(0, 1).find((s) => FIRST_STEP_RE.test(s));
  if (step) {
    return clip(
      capitalize(
        step.replace(ELIGIBILITY_LEAD_RE, "").replace(" listed above", ""),
      ),
      ELIGIBILITY_MAX_CHARS,
    );
  }
  const sentence = String(detail?.summary ?? "")
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .find((s) => ELIGIBILITY_SENTENCE_RE.test(s));
  return sentence
    ? clip(
        capitalize(sentence.replace(/^Eligibility:\s*/, "").trim()),
        ELIGIBILITY_MAX_CHARS,
      )
    : null;
}

const GATE_RE =
  /\b(?:VCs?|venture|investor[- ](?:network|backed)|accelerators?|YC|Y Combinator|NVIDIA Inception|referral|member of|startup[- ]partner)\b/i;
// "under $5M VC raised" limits funding; it does not ask for a backer.
const FUNDING_CAP_RE =
  /\b(?:under|less than|no more than)\s+\$[\d.,]+[KkMm]?\s+(?:in\s+)?(?:VC|venture)\b/gi;

/** True when the stated terms name an investor, accelerator or partner. */
export function isGated(text) {
  return GATE_RE.test(text.replace(FUNDING_CAP_RE, ""));
}

export function buildStartupStack(index, details, layers) {
  const layerOf = new Map(
    LAYER_IDS.flatMap((id) => layers[id].map((provider) => [provider, id])),
  );
  // A slug override beats the wording-based guess (config/startup-layers.yaml).
  const gatedOf = (slug, text) =>
    layers.gated.includes(slug) ||
    (!layers.open.includes(slug) && isGated(text));
  const groups = new Map([...LAYER_IDS, OTHER_LAYER].map((id) => [id, []]));
  let total = 0;
  let counted = 0;
  let programs = 0;
  for (const offer of index.offers) {
    if (offer.status !== "active" || offer.listing_type === "community") continue;
    const startup =
      offer.category === "startup_program" &&
      !layers.exclude.includes(offer.slug);
    const ambassador =
      offer.category === "ambassador" && layers.ambassadors.includes(offer.slug);
    if (!startup && !ambassador) continue;
    const paused = isPaused(offer.amount);
    const eligibility = eligibilityGist(details[offer.slug]);
    const usd =
      startup && !paused
        ? (layers.counted_usd[offer.slug] ?? statedCreditUsd(offer.amount))
        : null;
    if (startup) programs += 1;
    if (usd !== null) {
      total += usd;
      counted += 1;
    }
    groups.get(layerOf.get(offer.provider) ?? OTHER_LAYER).push({
      slug: offer.slug,
      title: offer.title,
      provider: offer.provider,
      amount: offer.amount,
      expiry_date: offer.expiry_date,
      eligibility,
      ambassador,
      gated: gatedOf(offer.slug, `${offer.amount} ${eligibility ?? ""}`),
      paused,
      usd,
      open_usd: layers.open_tier_usd[offer.slug] ?? null,
    });
  }
  // The order the guide recommends: open programs, then gated ones, then
  // ambassador programs, then anything paused; bigger stated amounts first.
  // A gated program with an open tier sits with the open ones, at the amount
  // anyone can apply for.
  const rank = (o) =>
    o.paused ? 3 : o.ambassador ? 2 : o.gated && o.open_usd === null ? 1 : 0;
  const reach = (o) => o.open_usd ?? o.usd ?? 0;
  for (const list of groups.values()) {
    list.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        reach(b) - reach(a) ||
        (a.slug < b.slug ? -1 : 1),
    );
  }
  return {
    total_usd: total,
    counted,
    programs,
    layers: [...groups]
      .filter(([, offers]) => offers.length > 0)
      .map(([id, offers]) => ({ id, offers })),
  };
}

/* ------------------------------- ended log ------------------------------ */

// "# Ended: …", "# ENDED 2026-11-23: …", "# Ended 2026-10-22 per X: …",
// "# 2026-11-16 re-check: EXPIRED. …", "# 2026-11-02: EXPIRED (#649). …"
const ENDED_HEAD_RE =
  /^(?:\d{4}-\d{2}-\d{2}(?:\s+re-?check)?:\s*)?(?:Ended|ENDED|Expired|EXPIRED)(?:\s+\d{4}-\d{2}-\d{2}[^:]*)?\s*(?:\([^)]*\))?\s*[:.]\s*(.*)$/;
// A comment line that starts another note, so the reason stops before it.
const NEXT_NOTE_RE =
  /^(?:Lead|Known conflict|Successor entry|No end date|Not covered|Verified|Verification|Hunted|\d{4}-\d{2}-\d{2})\b/;

/**
 * The end reason written in an offer file's evidence comments, or null. Only
 * comment lines that open with "Ended" / "Expired" count; the first sentence
 * is returned (more when a quotation would otherwise be cut open).
 */
export function parseEndedReason(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => (l.startsWith("#") ? l.replace(/^#\s?/, "").trim() : null));
  let start = -1;
  lines.forEach((l, i) => {
    if (l !== null && ENDED_HEAD_RE.test(l)) start = i;
  });
  if (start < 0) return null;
  const parts = [ENDED_HEAD_RE.exec(lines[start])[1]];
  for (const line of lines.slice(start + 1)) {
    if (!line || NEXT_NOTE_RE.test(line)) break;
    parts.push(line);
  }
  const body = parts
    .join(" ")
    .replace(/\s*\(#\d+[^)]*\)/g, "")
    .replaceAll("`", "")
    .replace(/\s+/g, " ")
    .replaceAll(" : ", ": ")
    .trim();
  let reason = "";
  for (const sentence of body.split(/(?<=[.!?]["”)]?)\s+(?=["“(]?[A-Z]|expiry_date\b)/)) {
    reason = reason ? `${reason} ${sentence}` : sentence;
    if ((reason.match(/"/g) ?? []).length % 2 === 0) break;
  }
  return reason ? clip(capitalize(reason), REASON_MAX_CHARS) : null;
}

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );

/** True when `text` names the day `iso` ("November 30", "Nov 30", ISO). */
function statesDate(text, iso) {
  const [, month, day] = iso.split("-").map(Number);
  const name = MONTHS[month - 1];
  return new RegExp(
    `${iso}|\\b(?:${name}|${name.slice(0, 3)}\\.?)\\s+${day}\\b|\\b${day}\\s+(?:${name}|${name.slice(0, 3)})\\b`,
  ).test(text);
}

/** The reason shown for one expired offer. */
export function endedReason(offer, comment) {
  if (comment) return comment;
  if (offer.listing_type === "community") return REASON_COMMUNITY;
  // The date was listed before the end: the last check is older, or the offer
  // text itself names the day. Otherwise the date may only be the day a check
  // found the offer gone, so the neutral sentence is all that can be said.
  if (
    offer.verified_date < offer.expiry_date ||
    statesDate(`${offer.title} ${offer.amount}`, offer.expiry_date)
  ) {
    return REASON_LISTED_DATE;
  }
  return REASON_FALLBACK;
}

function daysBefore(today, days) {
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - days);
  return day.toISOString().slice(0, 10);
}

export function buildEndedLog(index, reasons, today) {
  const since = daysBefore(today, ENDED_WINDOW_DAYS);
  const pulledSince = daysBefore(today, PULLED_WINDOW_DAYS);
  const ended = index.offers
    .filter((o) => o.status === "expired" && o.expiry_date >= since)
    .sort((a, b) =>
      a.expiry_date === b.expiry_date
        ? a.slug < b.slug
          ? -1
          : 1
        : a.expiry_date < b.expiry_date
          ? 1
          : -1,
    );
  return {
    // What the nightly check covers: live offers, minus the community and
    // unconfirmed listings it never re-checks.
    rechecked: index.offers.filter(
      (o) =>
        o.status === "active" &&
        o.listing_type !== "community" &&
        o.verification !== "unverified",
    ).length,
    pulled_30d: ended.filter((o) => o.expiry_date >= pulledSince).length,
    offers: ended.map((o) => ({
      slug: o.slug,
      title: o.title,
      provider: o.provider,
      expiry_date: o.expiry_date,
      reason: endedReason(o, reasons[o.slug]),
    })),
  };
}

export function buildGuides(index, details, layers, reasons) {
  return {
    generated_at: index.generated_at,
    startup: buildStartupStack(index, details, layers),
    ended: buildEndedLog(index, reasons, index.generated_at.slice(0, 10)),
  };
}
