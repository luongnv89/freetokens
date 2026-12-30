#!/usr/bin/env node
// Build-time data pipeline (tasks.md Task 1.4, epic #114): reads offers/*.yaml
// and offers/details/*.json and emits the JSON artifacts the React app
// consumes. YAML stays the source of truth; this script never writes there.
//
// Semantics mirror scripts/build.py exactly: same flat-YAML subset, same
// validation error messages, same build-time `status` computation (ADR 0001 —
// expiry is evaluated against the BUILD clock, never a client clock) and the
// same index.json wrapper shape. Order differs deliberately: newest-ADDED
// first (see readAddedDates), which the Python builder had no way to express.
//
// Usage: node scripts/load-offers.mjs [--offers-dir ../offers] [--out src/data]

import {
  readdir,
  readFile,
  writeFile,
  mkdir,
  rm,
  lstat,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ArtifactSchemaError,
  validateIndexData,
  validateJsonlText,
} from "./validate-artifacts.mjs";
import { defaultLeadsDir, loadLeads } from "./load-leads.mjs";
import { defaultDealsDir, loadDeals } from "./load-deals.mjs";
import { defaultHackathonsDir, loadHackathons } from "./load-hackathons.mjs";
import {
  buildGuides,
  defaultLayersPath,
  loadLayers,
  parseEndedReason,
} from "./load-guides.mjs";

const REQUIRED_FIELDS = [
  "title",
  "provider",
  "category",
  "amount",
  "expiry_date",
  "source_url",
  "verified_date",
  "verification",
  "review_status",
  "signup",
];
const CATEGORIES = [
  "api_provider",
  "coding",
  "image",
  "voice",
  "video",
  "ambassador",
  "startup_program",
  "student",
  "oss_program",
];
const VERIFICATION_LEVELS = ["social_proof", "unverified"];
const REVIEW_STATUSES = ["verified", "unverified", "under-review", "to-be-verified"];
const SIGNUP_MODES = ["none", "required"];
const NULL_TOKENS = new Set(["null", "~", ""]);
const DETAILS_DIRNAME = "details";

// Community offers (#748): promo codes and giveaways a person shared. Mirrors
// scripts/offer_model.py (COMMUNITY_* constants, _validate_community) — the
// Python content gate and this loader enforce the same rules. freetokens does
// not verify these, so both trust labels are pinned to "unverified".
export const LISTING_TYPE_COMMUNITY = "community";
const COMMUNITY_SUBTYPES = ["promo_code", "giveaway"];
const COMMUNITY_ADDED_BY = ["luong"];
export const COMMUNITY_FIELDS = [
  "listing_type",
  "community_subtype",
  "added_by",
  "shared_by_handle",
  "shared_by_name",
  "shared_by_post_date",
  "promo_code",
  "codes_available",
  "entries_close",
  "timezone_note",
];
const COMMUNITY_REQUIRED = [
  "community_subtype",
  "added_by",
  "shared_by_handle",
  "shared_by_post_date",
];
const COMMUNITY_SUBTYPE_ONLY = {
  promo_code: "promo_code",
  codes_available: "giveaway",
  entries_close: "giveaway",
};
const HANDLE_RE = /^[A-Za-z0-9_]{1,30}$/;
const PROMO_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const CODES_AVAILABLE_RE = /^[1-9][0-9]{0,5}$/;
const COMMUNITY_TEXT_MAX_CHARS = 200;

export class OfferError extends Error {}

function parseScalar(raw) {
  const value = raw.trim();
  if (
    value.length >= 2 &&
    value[0] === value[value.length - 1] &&
    (value[0] === '"' || value[0] === "'")
  ) {
    return value.slice(1, -1);
  }
  if (NULL_TOKENS.has(value.toLowerCase())) return null;
  return value;
}

export function parseOfferText(text, filename) {
  const data = {};
  text.split(/\r?\n/).forEach((line, i) => {
    const lineno = i + 1;
    const stripped = line.trim();
    if (!stripped || stripped.startsWith("#")) return;
    if (line.startsWith(" ") || line.startsWith("\t")) {
      throw new OfferError(
        `${filename}:${lineno}: nested/indented lines are not allowed ` +
          "(offer files are flat key/value documents)",
      );
    }
    const sep = line.indexOf(":");
    if (sep === -1) {
      throw new OfferError(`${filename}:${lineno}: expected 'key: value'`);
    }
    const key = line.slice(0, sep).trim();
    if (!key || key.includes(" ")) {
      throw new OfferError(
        `${filename}:${lineno}: invalid field name ${JSON.stringify(key)}`,
      );
    }
    if (key in data) {
      throw new OfferError(
        `${filename}:${lineno}: duplicate field ${JSON.stringify(key)}`,
      );
    }
    data[key] = parseScalar(line.slice(sep + 1));
  });
  return data;
}

function parseDate(value, field, filename) {
  if (typeof value !== "string") {
    throw new OfferError(
      `${filename}: ${field} must be a YYYY-MM-DD date, got ${JSON.stringify(value)} ` +
        "(this field is not nullable)",
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new OfferError(
      `${filename}: ${field} must be a YYYY-MM-DD date, got ${JSON.stringify(value)}`,
    );
  }
  const day = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
    throw new OfferError(
      `${filename}: ${field} must be a YYYY-MM-DD date, got ${JSON.stringify(value)}`,
    );
  }
  return value;
}

export function validateOffer(data, filename, today) {
  const missing = REQUIRED_FIELDS.filter((f) => !(f in data));
  if (missing.length) {
    throw new OfferError(
      `${filename}: missing required fields: ${missing.join(", ")}`,
    );
  }
  const unknown = Object.keys(data).filter(
    (k) => !REQUIRED_FIELDS.includes(k) && !COMMUNITY_FIELDS.includes(k),
  );
  if (unknown.length) {
    throw new OfferError(
      `${filename}: unknown fields: ${unknown.sort().join(", ")}`,
    );
  }

  for (const field of ["title", "provider", "amount"]) {
    if (typeof data[field] !== "string" || !data[field].trim()) {
      throw new OfferError(`${filename}: ${field} must be a non-empty string`);
    }
  }

  if (!CATEGORIES.includes(data.category)) {
    throw new OfferError(
      `${filename}: category must be one of ${CATEGORIES.join("|")}, got ${JSON.stringify(data.category)}`,
    );
  }
  if (!VERIFICATION_LEVELS.includes(data.verification)) {
    throw new OfferError(
      `${filename}: verification must be one of ${VERIFICATION_LEVELS.join("|")}, got ${JSON.stringify(data.verification)}`,
    );
  }
  if (!REVIEW_STATUSES.includes(data.review_status)) {
    throw new OfferError(
      `${filename}: review_status must be one of ${REVIEW_STATUSES.join("|")}, got ${JSON.stringify(data.review_status)}`,
    );
  }
  if (!SIGNUP_MODES.includes(data.signup)) {
    throw new OfferError(
      `${filename}: signup must be one of ${SIGNUP_MODES.join("|")}, got ${JSON.stringify(data.signup)}`,
    );
  }

  if (data.expiry_date !== null) {
    data.expiry_date = parseDate(data.expiry_date, "expiry_date", filename);
  }
  data.verified_date = parseDate(data.verified_date, "verified_date", filename);
  if (data.verified_date > today) {
    throw new OfferError(
      `${filename}: verified_date is in the future (${data.verified_date})`,
    );
  }

  const url = data.source_url;
  if (
    typeof url !== "string" ||
    !(url.startsWith("http://") || url.startsWith("https://"))
  ) {
    throw new OfferError(
      `${filename}: source_url must be an http(s) URL, got ${JSON.stringify(url)}`,
    );
  }
  validateCommunity(data, filename, today);
  return data;
}

function tomorrowISO(today) {
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

/** Rules for `listing_type: community` (#748); a no-op on regular offers. */
function validateCommunity(data, filename, today) {
  const present = COMMUNITY_FIELDS.filter((k) => k in data);
  if (!("listing_type" in data)) {
    if (present.length) {
      throw new OfferError(
        `${filename}: ${present.join(", ")} only valid with listing_type: community`,
      );
    }
    return;
  }
  if (data.listing_type !== LISTING_TYPE_COMMUNITY) {
    throw new OfferError(
      `${filename}: listing_type must be ${LISTING_TYPE_COMMUNITY} (omit it for a regular offer), got ${JSON.stringify(data.listing_type)}`,
    );
  }
  const missing = COMMUNITY_REQUIRED.filter((k) => data[k] == null);
  if (missing.length) {
    throw new OfferError(
      `${filename}: community offer missing required fields: ${missing.join(", ")}`,
    );
  }
  const subtype = data.community_subtype;
  if (!COMMUNITY_SUBTYPES.includes(subtype)) {
    throw new OfferError(
      `${filename}: community_subtype must be one of ${COMMUNITY_SUBTYPES.join("|")}, got ${JSON.stringify(subtype)}`,
    );
  }
  if (!COMMUNITY_ADDED_BY.includes(data.added_by)) {
    throw new OfferError(
      `${filename}: added_by must be ${COMMUNITY_ADDED_BY.join("|")} (only Luong adds community offers), got ${JSON.stringify(data.added_by)}`,
    );
  }
  for (const field of ["verification", "review_status"]) {
    if (data[field] !== "unverified") {
      throw new OfferError(
        `${filename}: ${field} must be unverified on a community offer (freetokens does not verify it)`,
      );
    }
  }
  if (!HANDLE_RE.test(String(data.shared_by_handle))) {
    throw new OfferError(
      `${filename}: shared_by_handle must be the bare account handle (letters, digits, underscore; no @), got ${JSON.stringify(data.shared_by_handle)}`,
    );
  }
  for (const field of ["shared_by_name", "timezone_note"]) {
    if (!(field in data)) continue;
    const value = data[field];
    if (typeof value !== "string" || !value.trim()) {
      throw new OfferError(`${filename}: ${field} must be a non-empty string`);
    }
    if (value.length > COMMUNITY_TEXT_MAX_CHARS) {
      throw new OfferError(
        `${filename}: ${field} exceeds ${COMMUNITY_TEXT_MAX_CHARS} characters (${value.length} given)`,
      );
    }
  }
  data.shared_by_post_date = parseDate(
    data.shared_by_post_date,
    "shared_by_post_date",
    filename,
  );
  if (data.shared_by_post_date > tomorrowISO(today)) {
    throw new OfferError(
      `${filename}: shared_by_post_date is in the future (${data.shared_by_post_date})`,
    );
  }
  for (const [field, owner] of Object.entries(COMMUNITY_SUBTYPE_ONLY)) {
    if (field in data && subtype !== owner) {
      throw new OfferError(
        `${filename}: ${field} is only valid on a ${owner} community offer`,
      );
    }
  }
  if (subtype === "promo_code") {
    const code = data.promo_code;
    if (typeof code !== "string" || !PROMO_CODE_RE.test(code)) {
      throw new OfferError(
        `${filename}: promo_code is required on a promo_code community offer (letters, digits, - or _; quoted from the post), got ${JSON.stringify(code ?? null)}`,
      );
    }
    return;
  }
  if ("codes_available" in data) {
    const raw = data.codes_available;
    if (typeof raw !== "string" || !CODES_AVAILABLE_RE.test(raw)) {
      throw new OfferError(
        `${filename}: codes_available must be a positive whole number, got ${JSON.stringify(raw)}`,
      );
    }
    data.codes_available = Number(raw);
  }
  if ("entries_close" in data) {
    data.entries_close = parseDate(data.entries_close, "entries_close", filename);
    if (!("timezone_note" in data)) {
      throw new OfferError(
        `${filename}: timezone_note is required with entries_close (quote the post's time zone, or write: no time zone given)`,
      );
    }
    // A giveaway expires through expiry_date, so the two must agree: the
    // build drops the entry once entries_close has ended on its UTC clock.
    if (data.expiry_date !== data.entries_close) {
      throw new OfferError(
        `${filename}: expiry_date must equal entries_close (${data.entries_close}) on a giveaway`,
      );
    }
  }
}

/** True for a community listing (#748): shared by a person, not verified. */
export function isCommunity(offer) {
  return offer.listing_type === LISTING_TYPE_COMMUNITY;
}

/**
 * The index's nested `community` object (#748), mirroring
 * scripts/offer_model.py community_entry(): the flat shared_by_* keys re-nest
 * as `shared_by`, and the post link is the entry's source_url. Keys the post
 * did not state are omitted, never filled in.
 */
export function communityEntry(offer) {
  const sharedBy = { handle: offer.shared_by_handle };
  if ("shared_by_name" in offer) sharedBy.name = offer.shared_by_name;
  sharedBy.post_url = offer.source_url;
  sharedBy.post_date = offer.shared_by_post_date;
  const entry = {
    subtype: offer.community_subtype,
    added_by: offer.added_by,
    shared_by: sharedBy,
  };
  for (const key of [
    "promo_code",
    "codes_available",
    "entries_close",
    "timezone_note",
  ]) {
    if (key in offer) entry[key] = offer[key];
  }
  return entry;
}

export function isExpired(offer, today) {
  // Null expiry means ongoing and never expires; expiring *today* is active.
  return offer.expiry_date !== null && offer.expiry_date < today;
}

export function todayISO(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export async function loadOffers(offersDir, today = todayISO()) {
  // Recurse into subdirectories (e.g. offers/archive/) so archived offers
  // are loaded alongside live ones.
  const entries = await readdir(offersDir);
  // Identify subdirectories (skip ., .., and details/)
  const subdirs = [];
  for (const f of entries) {
    if (f === "." || f === ".." || f === DETAILS_DIRNAME) continue;
    const st = await lstat(path.join(offersDir, f));
    if (st.isDirectory()) subdirs.push(f);
  }
  const candidates = [
    ...entries
      .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
      .map((f) => ({ dir: offersDir, name: f })),
    ...(
      await Promise.all(
        subdirs.map(async (subdir) => {
          const subEntries = await readdir(path.join(offersDir, subdir));
          return subEntries
            .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
            .map((f) => ({ dir: path.join(offersDir, subdir), name: f }));
        }),
      )
    ).flat(),
  ];
  const offers = [];
  for (const { dir, name } of candidates) {
    const full = path.join(dir, name);
    const slug = name.replace(/\.(yaml|yml)$/, "");
    const text = await readFile(full, "utf8");
    const data = parseOfferText(text, full);
    const offer = validateOffer(data, full, today);
    offer.slug = slug;
    // Why it ended, from the file's evidence comments (#1016). Build-internal:
    // buildIndex picks its fields by name, so this never reaches index.json.
    const reason = parseEndedReason(text);
    if (reason) offer.ended_reason = reason;
    offers.push(offer);
  }
  const seen = new Set();
  for (const offer of offers) {
    if (seen.has(offer.slug)) {
      throw new OfferError(
        `duplicate slug ${JSON.stringify(offer.slug)}: rename one file so every offers/*.yaml slug is unique`,
      );
    }
    seen.add(offer.slug);
  }
  return offers;
}

export async function loadDetails(offersDir, validSlugs) {
  const detailsDir = path.join(offersDir, DETAILS_DIRNAME);
  const details = {};
  if (!existsSync(detailsDir)) return details;
  // Collect detail files from the root details/ and any subdirectories
  const entries = await readdir(detailsDir);
  const subdirs = [];
  for (const f of entries) {
    if (f === "." || f === "..") continue;
    const st = await lstat(path.join(detailsDir, f));
    if (st.isDirectory()) subdirs.push(f);
  }
  const paths = [
    ...entries
      .filter((f) => f.endsWith(".json") && !subdirs.includes(f))
      .map((f) => ({ dir: detailsDir, name: f })),
    ...(
      await Promise.all(
        subdirs.map(async (subdir) => {
          const subEntries = await readdir(path.join(detailsDir, subdir));
          return subEntries
            .filter((f) => f.endsWith(".json"))
            .map((f) => ({ dir: path.join(detailsDir, subdir), name: f }));
        }),
      )
    ).flat(),
  ];
  for (const { dir, name } of paths) {
    const full = path.join(dir, name);
    const slug = name.replace(/\.json$/, "");
    if (!validSlugs.includes(slug)) {
      throw new OfferError(
        `${full}: no offer named ${JSON.stringify(slug)}; delete this detail file or fix its file name`,
      );
    }
    try {
      details[slug] = JSON.parse(await readFile(full, "utf8"));
    } catch (exc) {
      throw new OfferError(`${full}: invalid JSON (${exc.message})`);
    }
  }
  return details;
}

/**
 * When each offer file was FIRST committed, read from git history.
 *
 * The schema has no "added" date and is not ours to extend, but the listing
 * needs one: `verified_date` is when an offer was last CHECKED, and a
 * re-verification sweep sets it to the same day for every file at once — all
 * 47 live offers currently share one verified_date, which is why sorting by
 * it is a no-op and why the default order was really alphabetical. The first
 * commit that added a file is the one honest record of when the offer showed
 * up, it costs the curator nothing to maintain, and a new offer gets the
 * right date automatically.
 *
 * One `git log` for the whole directory rather than one per file. Walking
 * newest-first and overwriting means the value left behind is the OLDEST add
 * for each path, which is what "when did this first appear" means for a file
 * that was removed and later restored.
 *
 * Returns {} on any failure — no git binary, no repository, or a shallow
 * clone with no history (CI checkouts default to depth 1, which is why
 * deploy.yml and validate.yml now ask for the full history). Callers must
 * treat an empty map as "unknown" and fall back, never as "all equal".
 */
export function readAddedDates(offersDir) {
  let out = "";
  try {
    out = execFileSync(
      "git",
      ["log", "--diff-filter=A", "--name-only", "--format=%as", "--", "."],
      { cwd: offersDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
  } catch {
    return {};
  }
  const added = {};
  let date = "";
  for (const raw of out.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(line)) {
      date = line;
      continue;
    }
    if (!line.endsWith(".yaml") || !date) continue;
    added[path.basename(line, ".yaml")] = date;
  }
  return added;
}

const ALWAYS_FREE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Where the curated "Always free" list lives: config/, beside offers/. */
export function defaultAlwaysFreePath(offersDir) {
  return path.join(offersDir, "..", "config", "always-free.yaml");
}

/**
 * Parse config/always-free.yaml (#612): a YAML sequence of offer slugs, one
 * `- slug` per line, comments and blank lines allowed. It lives OUTSIDE
 * offers/ on purpose — every offers/*.yaml is read as an offer. Anything
 * that is not a plain slug item is an error naming file and line, and so is
 * a slug listed twice.
 */
export function parseAlwaysFreeText(text, filename) {
  const slugs = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const stripped = line.replace(/(^|\s)#.*$/, "").trim();
    if (!stripped) return;
    const match = /^-\s+(\S+)$/.exec(stripped);
    const slug = match ? parseScalar(match[1]) : null;
    if (!slug || !ALWAYS_FREE_SLUG.test(slug)) {
      throw new OfferError(
        `${filename}:${i + 1}: expected "- <offer-slug>", got ${JSON.stringify(line.trim())}`,
      );
    }
    if (slugs.includes(slug)) {
      throw new OfferError(
        `${filename}:${i + 1}: slug ${JSON.stringify(slug)} is listed twice`,
      );
    }
    slugs.push(slug);
  });
  return slugs;
}

/**
 * The curated slugs, checked against the loaded catalog. A slug that names no
 * offer fails the build — a typo or a deleted offer must be fixed in the list,
 * never silently ignored. Expired or early (`verification: unverified`)
 * offers are NOT an error here: they stay listed and the home page skips them
 * (alwaysFreeOffers in src/lib/offers.ts), because offers expire on the build
 * clock without anyone editing the list. A missing file means no shelf.
 */
export async function loadAlwaysFree(filePath, validSlugs) {
  if (!filePath || !existsSync(filePath)) return [];
  const slugs = parseAlwaysFreeText(await readFile(filePath, "utf8"), filePath);
  for (const slug of slugs) {
    if (!validSlugs.includes(slug)) {
      throw new OfferError(
        `${filePath}: no offer named ${JSON.stringify(slug)}; remove it from the list or fix the slug (offers/<slug>.yaml)`,
      );
    }
  }
  return slugs;
}

export function buildIndex(offers, now = new Date(), addedDates = {}) {
  // Default order: newest-ADDED first, then newest-verified, ties by slug
  // ascending. The three keys are applied as successive stable sorts, last
  // key first. An offer with no known add date sorts after every offer that
  // has one and keeps the previous newest-verified-then-slug order among its
  // peers, so an empty `addedDates` (shallow clone, synthetic test fixtures)
  // degrades to exactly the behaviour this function had before.
  const addedOf = (o) => addedDates[o.slug] ?? "";
  const stamped = [...offers]
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .sort((a, b) =>
      a.verified_date < b.verified_date
        ? 1
        : a.verified_date > b.verified_date
          ? -1
          : 0,
    )
    .sort((a, b) => {
      const [ka, kb] = [addedOf(a), addedOf(b)];
      if (ka === kb) return 0;
      if (!ka) return 1;
      if (!kb) return -1;
      return ka < kb ? 1 : -1;
    })
    .map((offer) => ({
      ...offer,
      status: isExpired(offer, todayISO(now)) ? "expired" : "active",
    }));
  return {
    generated_at: now.toISOString().replace(/\.\d+Z$/, "Z"),
    count: stamped.length,
    active_count: stamped.filter((o) => o.status === "active").length,
    expired_count: stamped.filter((o) => o.status === "expired").length,
    offers: stamped.map((o) => ({
      slug: o.slug,
      title: o.title,
      provider: o.provider,
      category: o.category,
      amount: o.amount,
      expiry_date: o.expiry_date,
      source_url: o.source_url,
      verified_date: o.verified_date,
      added_date: addedOf(o) || null,
      verification: o.verification,
      review_status: o.review_status,
      signup: o.signup,
      status: o.status,
      ...(isCommunity(o)
        ? { listing_type: o.listing_type, community: communityEntry(o) }
        : {}),
    })),
  };
}

export async function runPipeline({
  offersDir,
  outDir,
  now = new Date(),
  alwaysFreePath = defaultAlwaysFreePath(offersDir),
  leadsDir = defaultLeadsDir(offersDir),
  dealsDir = defaultDealsDir(offersDir),
  hackathonsDir = defaultHackathonsDir(offersDir),
  layersPath = defaultLayersPath(offersDir),
}) {
  const today = todayISO(now);
  const offers = await loadOffers(offersDir, today);
  const index = buildIndex(offers, now, readAddedDates(offersDir));
  const details = await loadDetails(
    offersDir,
    offers.map((o) => o.slug),
  );
  index.always_free = await loadAlwaysFree(
    alwaysFreePath,
    offers.map((o) => o.slug),
  );
  // Deals (#809): paid discounts, never free offers. Their own section, so
  // count / active_count / offers / offers.jsonl never include one; expired
  // deals are dropped here, at build time.
  index.deals = await loadDeals(
    dealsDir,
    today,
    offers.map((o) => o.slug),
  );
  // Hackathons (#848): upcoming events, never free offers. Their own section,
  // like deals; events whose registration has closed are dropped here, at
  // build time.
  index.hackathons = await loadHackathons(hackathonsDir, today);

  await rm(outDir, { recursive: true, force: true });
  const detailsOut = path.join(outDir, DETAILS_DIRNAME);
  await mkdir(detailsOut, { recursive: true });
  await writeFile(
    path.join(outDir, "offers.json"),
    `${JSON.stringify(index, null, 2)}\n`,
  );
  await writeFile(
    path.join(outDir, "offers.jsonl"),
    index.offers.map((o) => JSON.stringify(o)).join("\n") + "\n",
  );
  for (const [slug, detail] of Object.entries(details)) {
    // Detail JSON passes through unchanged — it is already validated content.
    await writeFile(
      path.join(detailsOut, `${slug}.json`),
      `${JSON.stringify(detail, null, 2)}\n`,
    );
  }
  // Single slug-keyed map so Vite and prerender's esbuild can both import
  // one JSON module (issue #128). import.meta.glob is Vite-only and would
  // fail the prerender bundle.
  await writeFile(
    path.join(outDir, "details.json"),
    `${JSON.stringify(details, null, 2)}\n`,
  );

  // Unverified leads (#660) ship in their own artifact so they can never leak
  // into offers.json, index.json, the llms files or offer pages.
  const leads = await loadLeads(
    leadsDir,
    today,
    offers.map((o) => o.slug),
  );
  await writeFile(
    path.join(outDir, "unverified.json"),
    `${JSON.stringify({ generated_at: index.generated_at, count: leads.length, leads }, null, 2)}\n`,
  );

  // Guide pages (#1016): startup credit stack + ended-offers log. Their own
  // artifact, fetched only on those two routes.
  const reasons = Object.fromEntries(
    offers.map((o) => [o.slug, o.ended_reason]),
  );
  const guides = buildGuides(
    index,
    details,
    await loadLayers(layersPath),
    reasons,
  );
  await writeFile(
    path.join(outDir, "guides.json"),
    `${JSON.stringify(guides, null, 2)}\n`,
  );

  await validateWrittenArtifacts(outDir);
  return index;
}

// Data-contract gate (#120): the pipeline validates its OWN OUTPUT against
// schemas/offers-index.schema.json by reading the artifacts back off disk —
// a loader regression fails the build naming artifact and field instead of
// silently shipping a malformed index.
export async function validateWrittenArtifacts(outDir) {
  try {
    const written = JSON.parse(
      await readFile(path.join(outDir, "offers.json"), "utf8"),
    );
    validateIndexData(written, path.join(outDir, "offers.json"));
    const jsonl = await readFile(path.join(outDir, "offers.jsonl"), "utf8");
    const lines = validateJsonlText(jsonl, path.join(outDir, "offers.jsonl"));
    if (lines !== written.count || written.offers.length !== written.count) {
      throw new ArtifactSchemaError(
        `${path.join(outDir, "offers.json")}: count is ${written.count} but there are ` +
          `${written.offers.length} offers / ${lines} JSONL lines`,
      );
    }
  } catch (exc) {
    if (exc instanceof ArtifactSchemaError) throw new OfferError(exc.message);
    throw exc;
  }
}

async function main(argv) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  let offersDir = path.join(here, "..", "..", "offers");
  let outDir = path.join(here, "..", "src", "data");
  let indexJsonPath = null;
  // FREETOKENS_DEALS_DIR / --deals-dir point the build at another deals
  // folder (local previews of a test fixture); never set in CI or deploys.
  let dealsDir = process.env.FREETOKENS_DEALS_DIR || null;
  // Same for hackathons (#848): FREETOKENS_HACKATHONS_DIR / --hackathons-dir.
  let hackathonsDir = process.env.FREETOKENS_HACKATHONS_DIR || null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--offers-dir") offersDir = argv[++i];
    else if (argv[i] === "--out") outDir = argv[++i];
    else if (argv[i] === "--index-json") indexJsonPath = argv[++i];
    else if (argv[i] === "--deals-dir") dealsDir = argv[++i];
    else if (argv[i] === "--hackathons-dir") hackathonsDir = argv[++i];
  }
  const started = Date.now();
  const index = await runPipeline({
    offersDir,
    outDir,
    ...(dealsDir ? { dealsDir: path.resolve(dealsDir) } : {}),
    ...(hackathonsDir ? { hackathonsDir: path.resolve(hackathonsDir) } : {}),
  });
  // --index-json additionally writes the committed repo-root index.json
  // (the artifact load-offers.test.mjs deep-equals against offers/).
  if (indexJsonPath) {
    await writeFile(indexJsonPath, `${JSON.stringify(index, null, 2)}\n`);
  }
  console.log(
    `loaded ${index.count} offers (${index.active_count} active, ${index.expired_count} expired)` +
      ` + ${index.deals.length} running deals` +
      ` + ${index.hackathons.length} open hackathons` +
      ` -> ${path.join(outDir, "offers.json")}, offers.jsonl, details.json, details/*.json` +
      (indexJsonPath ? `, ${indexJsonPath}` : "") +
      ` in ${Date.now() - started}ms`,
  );
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`error: ${err.message}`);
    process.exit(1);
  });
}
