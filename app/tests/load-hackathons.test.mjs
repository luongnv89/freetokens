// Hackathons (#848): loader, build pipeline and llms output. Every date is
// injected (`today` / `now`): nothing here reads the real clock, so the suite
// passes under CI's +400-day clock shift. The only events used are the
// fictional fixtures in tests/fixtures/hackathons/, never hackathons/.
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  FORMATS,
  HackathonError,
  REGIONS,
  closingDate,
  isListedHackathon,
  loadHackathons,
  parseHackathonText,
  sortHackathons,
  validateHackathon,
} from "../scripts/load-hackathons.mjs";
import { runPipeline } from "../scripts/load-offers.mjs";
import HackathonsPage from "../src/components/HackathonsPage.tsx";
import HomePage from "../src/components/HomePage.tsx";

const APP_ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(APP_ROOT, "..");
const FIXTURE_DIR = path.join(REPO_ROOT, "tests", "fixtures", "hackathons");
const ONLINE = path.join(FIXTURE_DIR, "example-agents-online-hackathon.yaml");
const BERLIN = path.join(FIXTURE_DIR, "example-devtools-berlin.yaml");
const SCHEMA = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "schemas", "hackathon.schema.json"), "utf8"),
);
const TODAY = "2026-11-28";

const OFFER_YAML = [
  "title: Fixture Free Credits",
  "provider: Fixture Co",
  "category: coding",
  "amount: $10 in credits",
  "expiry_date: null",
  "source_url: https://fixture.example/credits",
  "verified_date: 2026-11-01",
  "verification: social_proof",
  "review_status: verified",
  "signup: required",
  "",
].join("\n");

function data(file = ONLINE, overrides = {}) {
  const parsed = parseHackathonText(readFileSync(file, "utf8"), file);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete parsed[key];
    else parsed[key] = value;
  }
  return parsed;
}

const check = (overrides = {}, file = ONLINE, today = TODAY) =>
  validateHackathon(data(file, overrides), file, today);

/** A throwaway repo layout: one free offer plus the hackathon fixtures. */
async function pipeline(now) {
  const root = mkdtempSync(path.join(tmpdir(), "ft-hackathons-"));
  try {
    mkdirSync(path.join(root, "offers"));
    writeFileSync(path.join(root, "offers", "fixture-free-credits.yaml"), OFFER_YAML);
    cpSync(FIXTURE_DIR, path.join(root, "hackathons"), { recursive: true });
    const out = path.join(root, "out");
    const index = await runPipeline({
      offersDir: path.join(root, "offers"),
      outDir: out,
      now: new Date(now),
    });
    return {
      index,
      jsonl: readFileSync(path.join(out, "offers.jsonl"), "utf8"),
      written: JSON.parse(readFileSync(path.join(out, "offers.json"), "utf8")),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("hackathon validator (#848)", () => {
  it("follows the schema's enums", () => {
    expect(FORMATS).toEqual(SCHEMA.properties.format.enum);
    expect(REGIONS).toEqual(SCHEMA.properties.location.properties.region.enum);
  });

  it("accepts every fixture and marks it kind: hackathon", () => {
    const entry = check();
    expect(entry).toMatchObject({
      kind: "hackathon",
      slug: "example-agents-online-hackathon",
      format: "online",
      location: null,
      registration_deadline: "2026-12-10",
    });
    expect(entry.prizes.lines[0]).toBe("First Place: $5,000 USD");
    expect(check({}, BERLIN).location).toEqual({
      city: "Berlin",
      country: "Germany",
      region: "europe",
    });
  });

  it("requires every schema field", () => {
    for (const field of SCHEMA.required) {
      expect(() => check({ [field]: undefined }), field).toThrow(
        new RegExp(`missing required field.*${field}`),
      );
    }
    expect(() => check({ amount: "$5" })).toThrow(/unknown field\(s\): amount/);
  });

  it("requires a location for in-person and hybrid events, and none for online ones", () => {
    expect(() => check({ location: null }, BERLIN)).toThrow(/location .* is required for a in-person event/);
    expect(() => check({ format: "hybrid", location: null }, BERLIN)).toThrow(/hybrid event/);
    expect(() =>
      check({ location: { city: "Berlin", country: "Germany", region: "europe" } }),
    ).toThrow(/location must be null for an online event/);
    expect(() =>
      check({ location: { city: "Berlin", country: "Germany", region: "emea" } }, BERLIN),
    ).toThrow(/location.region "emea"/);
    expect(() => check({ location: { city: "Berlin" } }, BERLIN)).toThrow(/exactly the keys/);
  });

  it("checks dates against each other and the injected clock", () => {
    expect(() => check({ end_date: "12/12/2026" })).toThrow(/end_date must be a YYYY-MM-DD/);
    expect(() => check({ start_date: "2026-12-20" })).toThrow(/start_date 2026-12-20 is after/);
    expect(() => check({ registration_deadline: "2026-12-13" })).toThrow(/registration_deadline .* after end_date/);
    expect(() => check({ registration_deadline: null, end_date: null })).toThrow(/both null/);
    expect(() => check({ verified_at: "2026-11-29" })).toThrow(/verified_at 2026-11-29 is in the future/);
  });

  it("requires prizes or credits, and caps text in code points", () => {
    const nothing = { lines: [], total: "unknown" };
    expect(() => check({ prizes: nothing, credits: undefined })).toThrow(/no prize lines, prize total or credits/);
    expect(check({ prizes: nothing }).credits).toMatch(/Example API credits/);
    expect(() => check({ themes: [] })).toThrow(/themes must be a non-empty list/);
    expect(() => check({ themes: ["x".repeat(41)] })).toThrow(/themes\[\] is longer than 40/);
    // 400 emoji are 800 UTF-16 units but 400 code points: allowed.
    expect(check({ eligibility: "🎉".repeat(400) }).eligibility).toHaveLength(800);
    expect(() => check({ eligibility: "🎉".repeat(401) })).toThrow(/longer than 400/);
    expect(() => check({ url: "http://example.com" })).toThrow(/url must be a plain https/);
  });

  it("parses one-line JSON values and rejects indented lines", () => {
    expect(() => parseHackathonText("title: x\n  city: y\n", "x.yaml")).toThrow(HackathonError);
    expect(() => parseHackathonText("themes: [\"a\",\n", "x.yaml")).toThrow(/invalid JSON/);
    expect(parseHackathonText('prizes: {"lines": [], "total": "unknown"}\n', "x.yaml")).toEqual({
      prizes: { lines: [], total: "unknown" },
    });
  });
});

describe("hackathon listing (#848)", () => {
  it("closes on the registration deadline, else the end date", () => {
    expect(closingDate(check())).toBe("2026-12-10");
    const hybrid = check({}, path.join(FIXTURE_DIR, "example-llm-hybrid-sf.yaml"));
    expect(closingDate(hybrid)).toBe("2026-11-29");
    expect(isListedHackathon(check(), "2026-12-10")).toBe(true);
    expect(isListedHackathon(check(), "2026-12-11")).toBe(false);
  });

  it("loads open events only, nearest closing day first", async () => {
    const listed = await loadHackathons(FIXTURE_DIR, TODAY);
    expect(listed.map((h) => h.slug)).toEqual([
      "example-devtools-berlin",
      "example-llm-hybrid-sf",
      "example-agents-online-hackathon",
    ]);
    expect(sortHackathons([...listed].reverse())).toEqual(listed);
    expect((await loadHackathons(FIXTURE_DIR, "2026-11-29")).map((h) => h.slug)).toEqual([
      "example-llm-hybrid-sf",
      "example-agents-online-hackathon",
    ]);
  });

  it("treats a missing folder as no events and rejects stray files", async () => {
    expect(await loadHackathons(path.join(tmpdir(), "ft-no-such-hackathons"), TODAY)).toEqual([]);
    const root = mkdtempSync(path.join(tmpdir(), "ft-hackathons-stray-"));
    try {
      writeFileSync(path.join(root, "notes.md"), "x");
      await expect(loadHackathons(root, TODAY)).rejects.toThrow(/unexpected entry/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("build pipeline keeps hackathons apart from free offers (#848)", () => {
  it("puts open events in index.hackathons only, never in the free counts", async () => {
    const { index, jsonl, written } = await pipeline("2026-11-28T06:00:00Z");
    expect(index.count).toBe(1);
    expect(index.offers.map((o) => o.slug)).toEqual(["fixture-free-credits"]);
    expect(index.hackathons.map((h) => h.slug)).toEqual([
      "example-devtools-berlin",
      "example-llm-hybrid-sf",
      "example-agents-online-hackathon",
    ]);
    expect(jsonl).not.toContain("example-");
    // The written artifact passed the index schema (runPipeline validates it).
    expect(written.hackathons).toEqual(index.hackathons);
  });

  it("drops every event once registration has closed", async () => {
    const { index } = await pipeline("2026-12-11T00:00:00Z");
    expect(index.hackathons).toEqual([]);
    const page = renderToStaticMarkup(createElement(HackathonsPage, { index }));
    expect(page).toContain("No open hackathons right now");
  });

  it("renders the deadline badge from the build day and keeps events off the home page", async () => {
    const { index } = await pipeline("2026-11-28T06:00:00Z");
    const page = renderToStaticMarkup(createElement(HackathonsPage, { index }));
    expect(page).toContain("closes today");
    expect(page).toContain("ends tomorrow");
    expect(page).toContain("closes in 12 days");
    const home = renderToStaticMarkup(createElement(HomePage, { index }));
    expect(home).toBe(
      renderToStaticMarkup(createElement(HomePage, { index: { ...index, hackathons: [] } })),
    );
  });
});

function generateLlms(hackathons) {
  const root = mkdtempSync(path.join(tmpdir(), "ft-llms-hackathons-"));
  try {
    const dataFile = path.join(root, "offers.json");
    writeFileSync(
      dataFile,
      JSON.stringify({
        generated_at: "2026-11-28T00:00:00Z",
        count: 1,
        active_count: 1,
        expired_count: 0,
        offers: [
          {
            slug: "fixture-free-credits",
            title: "Fixture Free Credits",
            provider: "Fixture Co",
            category: "coding",
            amount: "$10 in credits",
            expiry_date: null,
            source_url: "https://fixture.example/credits",
            verified_date: "2026-11-01",
            verification: "social_proof",
            review_status: "verified",
            signup: "required",
            status: "active",
          },
        ],
        hackathons,
      }),
    );
    execFileSync(
      process.execPath,
      [
        "scripts/generate-llms.mjs",
        "--data",
        dataFile,
        "--details",
        path.join(root, "missing.json"),
        "--public-dir",
        path.join(root, "public"),
        "--dist",
        path.join(root, "missing-dist"),
      ],
      { cwd: APP_ROOT, stdio: "pipe" },
    );
    return {
      short: readFileSync(path.join(root, "public", "llms.txt"), "utf8"),
      full: readFileSync(path.join(root, "public", "llms-full.txt"), "utf8"),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("llms files keep hackathons in their own section (#848)", () => {
  it("lists open events marked kind=hackathon, apart from the offers", async () => {
    const hackathons = await loadHackathons(FIXTURE_DIR, TODAY);
    const { short, full } = generateLlms(hackathons);
    for (const text of [short, full]) {
      expect(text).toContain("## Hackathons (events, not free offers)");
      expect(text).toContain(
        "- [Example DevTools Berlin](https://example.org/devtools-berlin): Example Org — kind=hackathon · format=in-person (Berlin, Germany) · registration closes 2026-11-28",
      );
      expect(text).toContain("ends 2026-11-29");
      expect(text).toContain("[Hackathons](https://freetokens.custats.info/hackathons.html)");
    }
    expect(short).toContain("from 1 active listings");
    const offersPart = short.slice(short.indexOf("## Offers"), short.indexOf("## Hackathons"));
    expect(offersPart).not.toContain("Example DevTools");
    expect(full).toContain("— 1 active offers.");
  });

  it("omits the section when no event is open but still links the page", () => {
    const { short } = generateLlms([]);
    expect(short).not.toContain("## Hackathons (");
    expect(short).toContain("[Hackathons](https://freetokens.custats.info/hackathons.html)");
  });
});
