// Hackathons (#848): reads hackathons/*.yaml and returns the open events for
// the `hackathons` section of offers.json / index.json. Mirrors
// scripts/hackathon_model.py, the CI content gate: both follow
// schemas/hackathon.schema.json (fields, enums, length limits), so a file the
// gate rejects also fails the build.
//
// A hackathon is NEVER a free offer. Events live in their own folder (the
// offer loader reads every subfolder of offers/), go to index.hackathons only
// — never index.offers, offers.jsonl, counts, search, the feed or offer
// pages — and each entry is marked kind: "hackathon". An event is listed
// through its closing day (registration_deadline, else end_date) and hidden
// from the next, judged against the BUILD clock like offer expiry (ADR 0001);
// nothing filters on the client.

import { readdir, readFile, stat } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = JSON.parse(
  readFileSync(
    path.join(here, "..", "..", "schemas", "hackathon.schema.json"),
    "utf8",
  ),
);
const PROPS = SCHEMA.properties;

export const REQUIRED_FIELDS = SCHEMA.required;
export const FIELDS = Object.keys(PROPS);
export const FORMATS = PROPS.format.enum;
export const REGIONS = PROPS.location.properties.region.enum;
const LIMITS = {
  title: PROPS.title.maxLength,
  organizer: PROPS.organizer.maxLength,
  credits: PROPS.credits.maxLength,
  eligibility: PROPS.eligibility.maxLength,
  existing_work_rule: PROPS.existing_work_rule.maxLength,
  theme: PROPS.themes.items.maxLength,
  prize_line: PROPS.prizes.properties.lines.items.maxLength,
  prize_total: PROPS.prizes.properties.total.maxLength,
  city: PROPS.location.properties.city.maxLength,
  country: PROPS.location.properties.country.maxLength,
};
const MAX_THEMES = PROPS.themes.maxItems;
const MAX_PRIZE_LINES = PROPS.prizes.properties.lines.maxItems;
const DATE_FIELDS = ["start_date", "end_date", "registration_deadline"];
const TEXT_FIELDS = ["title", "organizer", "eligibility", "existing_work_rule"];
const URL_FIELDS = ["url", "source_url"];
const UNKNOWN = "unknown";
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Length in Unicode code points, as Python's len() counts it.
const codePointLength = (value) => [...value].length;

export class HackathonError extends Error {}

function parseValue(raw, filename, lineno) {
  const value = raw.trim();
  if (["null", "~", ""].includes(value.toLowerCase())) return null;
  if ('["{'.includes(value[0])) {
    try {
      return JSON.parse(value);
    } catch (err) {
      throw new HackathonError(`${filename}:${lineno}: invalid JSON value (${err.message})`);
    }
  }
  if (value.length >= 2 && value[0] === "'" && value.endsWith("'")) {
    return value.slice(1, -1).replaceAll("''", "'");
  }
  return value;
}

/** Flat key: value subset; lists and objects are one-line JSON. */
export function parseHackathonText(text, filename) {
  const data = {};
  text.split(/\r?\n/).forEach((line, i) => {
    const lineno = i + 1;
    const stripped = line.trim();
    if (!stripped || stripped.startsWith("#")) return;
    if (line.startsWith(" ") || line.startsWith("\t")) {
      throw new HackathonError(`${filename}:${lineno}: nested/indented lines are not allowed`);
    }
    const sep = line.indexOf(":");
    const key = sep === -1 ? "" : line.slice(0, sep).trim();
    if (!key || key.includes(" ")) {
      throw new HackathonError(`${filename}:${lineno}: expected 'key: value'`);
    }
    if (Object.hasOwn(data, key)) {
      throw new HackathonError(`${filename}:${lineno}: duplicate field ${JSON.stringify(key)}`);
    }
    data[key] = parseValue(line.slice(sep + 1), filename, lineno);
  });
  return data;
}

const isDate = (v) =>
  typeof v === "string" &&
  DATE_RE.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const isPlainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const sameKeys = (obj, keys) =>
  Object.keys(obj).length === keys.length && keys.every((k) => Object.hasOwn(obj, k));

/** Validate one parsed hackathon against `today` (YYYY-MM-DD); returns the index entry. */
export function validateHackathon(data, filename, today) {
  const fail = (msg) => {
    throw new HackathonError(`${filename}: ${msg}`);
  };
  const text = (value, field, limit) => {
    if (typeof value !== "string" || !value.trim()) fail(`${field} must be a non-empty string`);
    if (codePointLength(value) > limit) fail(`${field} is longer than ${limit} characters`);
    return value.trim();
  };
  const slug = path.basename(filename).replace(/\.ya?ml$/, "");
  if (!SLUG_RE.test(slug)) fail("file name must be a lowercase hyphenated slug");
  const missing = REQUIRED_FIELDS.filter((f) => !Object.hasOwn(data, f));
  if (missing.length) fail(`missing required field(s): ${missing.join(", ")}`);
  const unknown = Object.keys(data).filter((k) => !FIELDS.includes(k));
  if (unknown.length) fail(`unknown field(s): ${unknown.sort().join(", ")}`);

  const entry = { kind: "hackathon", slug };
  for (const field of TEXT_FIELDS) entry[field] = text(data[field], field, LIMITS[field]);
  for (const field of URL_FIELDS) {
    const value = data[field];
    if (typeof value !== "string" || !value.startsWith("https://") || /\s/.test(value)) {
      fail(`${field} must be a plain https:// URL`);
    }
    entry[field] = value;
  }

  if (!FORMATS.includes(data.format)) {
    fail(`format ${JSON.stringify(data.format)} is not one of ${FORMATS.join(", ")}`);
  }
  entry.format = data.format;
  const location = data.location ?? null;
  if (data.format === "online") {
    if (location !== null) fail("location must be null for an online event");
    entry.location = null;
  } else {
    if (location === null) {
      fail(`location {city, country, region} is required for a ${data.format} event`);
    }
    if (!isPlainObject(location)) {
      fail("location must be a JSON object {city, country, region}");
    }
    if (!sameKeys(location, ["city", "country", "region"])) {
      fail(
        "location must have exactly the keys city, country, region " +
          `(got ${Object.keys(location).sort().join(", ") || "none"})`,
      );
    }
    entry.location = {
      city: text(location.city, "location.city", LIMITS.city),
      country: text(location.country, "location.country", LIMITS.country),
      region: location.region,
    };
    if (!REGIONS.includes(location.region)) {
      fail(
        `location.region ${JSON.stringify(location.region)} is not one of ${REGIONS.join(", ")}`,
      );
    }
  }

  for (const field of DATE_FIELDS) {
    const value = data[field];
    if (value !== null && !isDate(value)) {
      fail(`${field} must be a YYYY-MM-DD date, got ${JSON.stringify(value)}`);
    }
    entry[field] = value;
  }
  const { start_date: start, end_date: end, registration_deadline: deadline } = entry;
  if (deadline === null && end === null) {
    fail(
      "registration_deadline and end_date are both null; set at least one " +
        "so the build knows when to hide the event",
    );
  }
  if (start && end && start > end) fail(`start_date ${start} is after end_date ${end}`);
  if (deadline && end && deadline > end) {
    fail(`registration_deadline ${deadline} is after end_date ${end}`);
  }

  if (!Array.isArray(data.themes) || data.themes.length === 0) {
    fail("themes must be a non-empty list of strings");
  }
  if (data.themes.length > MAX_THEMES) fail(`themes has more than ${MAX_THEMES} entries`);
  entry.themes = data.themes.map((t) => text(t, "themes[]", LIMITS.theme));

  const prizes = data.prizes;
  if (!isPlainObject(prizes) || !sameKeys(prizes, ["lines", "total"])) {
    fail("prizes must be a JSON object with exactly the keys lines, total");
  }
  if (!Array.isArray(prizes.lines)) fail("prizes.lines must be a list of quoted prize lines");
  if (prizes.lines.length > MAX_PRIZE_LINES) {
    fail(`prizes.lines has more than ${MAX_PRIZE_LINES} lines`);
  }
  entry.prizes = {
    lines: prizes.lines.map((l) => text(l, "prizes.lines[]", LIMITS.prize_line)),
    total: text(prizes.total, "prizes.total", LIMITS.prize_total),
  };
  if (data.credits != null) entry.credits = text(data.credits, "credits", LIMITS.credits);
  if (!entry.prizes.lines.length && entry.prizes.total === UNKNOWN && !entry.credits) {
    fail(
      "no prize lines, prize total or credits; an event is listed only " +
        "when its page shows prizes or API credits",
    );
  }

  if (!isDate(data.verified_at)) {
    fail(`verified_at must be a YYYY-MM-DD date, got ${JSON.stringify(data.verified_at)}`);
  }
  if (data.verified_at > today) {
    fail(`verified_at ${data.verified_at} is in the future (today is ${today})`);
  }
  entry.verified_at = data.verified_at;
  return entry;
}

/** The day registration closes: registration_deadline, else end_date. */
export function closingDate(hackathon) {
  return hackathon.registration_deadline ?? hackathon.end_date;
}

/** Listed through its closing day, hidden from the next (build clock). */
export function isListedHackathon(hackathon, today) {
  return closingDate(hackathon) >= today;
}

// Code-unit order, like Python's sorted(), so both give one order.
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Nearest closing day first, then title, then slug. */
export function sortHackathons(hackathons) {
  return [...hackathons].sort(
    (a, b) =>
      cmp(closingDate(a), closingDate(b)) ||
      cmp(a.title, b.title) ||
      cmp(a.slug, b.slug),
  );
}

/**
 * Load every hackathon under `dir` and return the ones still open on `today`.
 * A missing folder is an empty list; a stray file or an invalid event fails
 * the build.
 */
export async function loadHackathons(dir, today) {
  if (!dir || !existsSync(dir)) return [];
  const hackathons = [];
  for (const file of (await readdir(dir)).sort()) {
    if (file === ".gitkeep") continue;
    const filename = path.join(dir, file);
    if (!file.endsWith(".yaml") || !(await stat(filename)).isFile()) {
      throw new HackathonError(`${filename}: unexpected entry; hackathons are <slug>.yaml files only`);
    }
    const hackathon = validateHackathon(
      parseHackathonText(await readFile(filename, "utf8"), filename),
      filename,
      today,
    );
    if (isListedHackathon(hackathon, today)) hackathons.push(hackathon);
  }
  return sortHackathons(hackathons);
}

export function defaultHackathonsDir(offersDir) {
  return path.join(offersDir, "..", "hackathons");
}
