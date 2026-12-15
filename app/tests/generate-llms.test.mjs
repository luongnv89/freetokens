import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const APP_ROOT = path.resolve(import.meta.dirname, "..");
const MAX_FULL_BYTES = 200 * 1024;

function offer(i, pad = 0, overrides = {}) {
  return {
    slug: `test-offer-${i}`,
    title: `Test Offer ${i}`,
    provider: "TestCo",
    category: "api_provider",
    amount: `$${10 + i} free credits` + (pad ? " ".repeat(pad) + "x" : ""),
    expiry_date: null,
    source_url: "https://example.com/free",
    verified_date: "2026-09-25",
    verification: "social_proof",
    review_status: "under-review",
    signup: "required",
    status: "active",
    ...overrides,
  };
}

function runGenerator({ count, pad = 0, offers, deals, hackathons } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "ft-llms-"));
  try {
    const dataFile = path.join(root, "offers.json");
    const publicDir = path.join(root, "public");
    const list =
      offers ?? Array.from({ length: count }, (_, i) => offer(i, pad));
    writeFileSync(
      dataFile,
      JSON.stringify({
        generated_at: "2026-09-25T00:00:00Z",
        count: list.length,
        active_count: list.length,
        expired_count: 0,
        offers: list,
        ...(deals ? { deals } : {}),
        ...(hackathons ? { hackathons } : {}),
      }),
    );
    execFileSync(
      process.execPath,
      [
        "scripts/generate-llms.mjs",
        "--data",
        dataFile,
        "--details",
        path.join(root, "missing-details.json"),
        "--public-dir",
        publicDir,
        "--dist",
        path.join(root, "missing-dist"),
      ],
      { cwd: APP_ROOT, stdio: "pipe" },
    );
    return {
      short: readFileSync(path.join(publicDir, "llms.txt"), "utf8"),
      full: readFileSync(path.join(publicDir, "llms-full.txt"), "utf8"),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("generate-llms llms-full.txt budget truncation", () => {
  it("emits every offer and the full footer when under budget", () => {
    const { full: text } = runGenerator({ count: 5 });
    expect(Buffer.byteLength(text, "utf8")).toBeLessThan(MAX_FULL_BYTES);
    expect(text).toContain("— 5 active offers.");
    expect(text).not.toContain(" of 5 active offers");
    expect((text.match(/^### /gm) ?? []).length).toBe(5);
    expect(text).toContain("## Pages");
    expect(text.trimEnd().endsWith("XML sitemap.")).toBe(true);
  });

  it("over budget: drops whole entries, keeps footer, honest header", () => {
    // ~300 offers at ~1.1KB each overflows the 200KB budget.
    const { full: text } = runGenerator({ count: 300, pad: 700 });
    const bytes = Buffer.byteLength(text, "utf8");
    expect(bytes).toBeLessThan(MAX_FULL_BYTES);

    // Footer survives the cut.
    expect(text).toContain("## Pages");
    expect(text.trimEnd().endsWith("XML sitemap.")).toBe(true);

    // Header honestly reports emitted-of-total.
    const m = text.match(/— (\d+) of (\d+) active offers \(truncated/);
    expect(m).not.toBeNull();
    const emitted = Number(m[1]);
    expect(Number(m[2])).toBe(300);
    expect(emitted).toBeGreaterThan(0);
    expect(emitted).toBeLessThan(300);

    // Every emitted `### ` section is complete — the cut lands on an
    // entry boundary, never mid-entry (the old 10%-slice bug).
    expect((text.match(/^### /gm) ?? []).length).toBe(emitted);
    const lastEntry = text.split("### ").pop();
    expect(lastEntry).toContain("- Page:");
    expect(lastEntry).toMatch(/- Summary: .+\n## Pages/);
  });
});

function deal(i, pad = 0) {
  return {
    slug: `test-deal-${i}`,
    title: `Test Deal ${i}`,
    provider: "DealCo",
    category: "coding_agent",
    discount: `${10 + i}% off` + (pad ? " ".repeat(pad) + "x" : ""),
    occasion: "black_friday",
    expiry_date: "2026-12-31",
    verified_date: "2026-09-25",
    source_url: "https://example.com/deal",
  };
}

function hackathon(i, { pad = 0, prizes } = {}) {
  return {
    slug: `test-hackathon-${i}`,
    title: `Test Hackathon ${i}`,
    organizer: "HackCo",
    url: `https://example.com/hack-${i}`,
    format: "online",
    location: null,
    registration_deadline: "2026-12-31",
    end_date: "2027-01-05",
    prizes: prizes ?? {
      lines: [],
      total: `$${1000 + i}` + (pad ? " ".repeat(pad) + "x" : ""),
    },
    credits: null,
    themes: ["ai"],
    verified_at: "2026-09-25",
    source_url: `https://example.com/hack-${i}`,
  };
}

const emittedOfferCount = (text) => (text.match(/^### /gm) ?? []).length;

// #920: deals and hackathons used to reserve their bytes before the offers
// filled the budget, so a growing events section pushed free offers out.
describe("generate-llms llms-full.txt budget order (#920)", () => {
  const events = {
    deals: Array.from({ length: 40 }, (_, i) => deal(i, 600)),
    hackathons: Array.from({ length: 40 }, (_, i) =>
      hackathon(i, { pad: 600 }),
    ),
  };

  it("never drops a free offer for deals or hackathons when over budget", () => {
    const offersOnly = runGenerator({ count: 300, pad: 700 }).full;
    const withEvents = runGenerator({ count: 300, pad: 700, ...events }).full;
    expect(Buffer.byteLength(withEvents, "utf8")).toBeLessThan(MAX_FULL_BYTES);
    expect(emittedOfferCount(withEvents)).toBe(emittedOfferCount(offersOnly));
    expect(withEvents).toContain(
      `— ${emittedOfferCount(offersOnly)} of 300 active offers (truncated`,
    );
    expect(withEvents.trimEnd().endsWith("XML sitemap.")).toBe(true);
  });

  it("trims hackathons and deals, not offers, when the offers fit alone", () => {
    // 100 offers at ~1.8KB fit alone (113 is the cap); 80 ~0.8KB event
    // lines on top would not.
    const { full } = runGenerator({ count: 100, pad: 700, ...events });
    expect(Buffer.byteLength(full, "utf8")).toBeLessThan(MAX_FULL_BYTES);
    expect(full).toContain("— 100 active offers.");
    expect(emittedOfferCount(full)).toBe(100);

    // Deals fill the leftover first, so this fixture trims the deals and
    // leaves no room for any hackathon line — only its omitted note.
    const dealLines = (full.match(/kind=deal/g) ?? []).length;
    expect(dealLines).toBeGreaterThan(0);
    expect(dealLines).toBeLessThan(40);
    expect(full.match(/kind=hackathon/g)).toBeNull();
    const shown = full.match(/This export shows (\d+) of 40 deals:/g);
    expect(shown).toEqual([`This export shows ${dealLines} of 40 deals:`]);
    expect(full).not.toMatch(/This export shows \d+ of 40 hackathons/);
    expect(full).toContain("This export omits all 40 hackathons");
    expect(full.trimEnd().endsWith("XML sitemap.")).toBe(true);
  });

  it("keeps every deal and hackathon in llms.txt", () => {
    const { short } = runGenerator({ count: 100, pad: 700, ...events });
    expect((short.match(/kind=deal/g) ?? []).length).toBe(40);
    expect((short.match(/kind=hackathon/g) ?? []).length).toBe(40);
    expect(short).not.toContain("This export shows");
    expect(short).not.toContain("This export omits");
  });

  it("replaces a section with no fitting entry by a one-line note", () => {
    // One deal or hackathon line alone is over 200KB, so none can fit; the
    // small hackathon section and the notes still do.
    const huge = 210 * 1024;
    const { full } = runGenerator({
      count: 5,
      deals: [deal(0, huge), deal(1, huge)],
      hackathons: [hackathon(0), hackathon(1)],
    });
    expect(Buffer.byteLength(full, "utf8")).toBeLessThan(MAX_FULL_BYTES);
    expect(emittedOfferCount(full)).toBe(5);
    expect(full.match(/kind=deal/g)).toBeNull();
    expect(full).not.toContain("## Deals");
    expect(full).toContain(
      "\nThis export omits all 2 deals (free offers get the 200KB llms-full budget first); see https://freetokens.custats.info/deals.html.\n",
    );
    expect((full.match(/kind=hackathon/g) ?? []).length).toBe(2);
    expect(full).not.toContain("omits all 2 hackathons");

    const { full: noHackathonFits } = runGenerator({
      count: 5,
      hackathons: [hackathon(0, { pad: huge }), hackathon(1, { pad: huge })],
    });
    expect(Buffer.byteLength(noHackathonFits, "utf8")).toBeLessThan(
      MAX_FULL_BYTES,
    );
    expect(noHackathonFits).toContain(
      "This export omits all 2 hackathons (free offers get the 200KB llms-full budget first); see https://freetokens.custats.info/hackathons.html.",
    );
    expect(noHackathonFits).not.toContain("omits all 0 deals");
    expect(noHackathonFits.trimEnd().endsWith("XML sitemap.")).toBe(true);
  });

  it("adds no omitted note when every entry fits", () => {
    const { full } = runGenerator({
      count: 5,
      deals: [deal(0)],
      hackathons: [hackathon(0)],
    });
    expect(full).not.toContain("This export omits");
    expect(full).not.toContain("This export shows");
  });
});

describe("generate-llms hackathon prize text (#920)", () => {
  const lines = ["€3,000 1st place", "€2,000 2nd place", "€1,000 3rd place"];

  it("falls back to the joined prize lines when the total is unknown", () => {
    const { short, full } = runGenerator({
      count: 1,
      hackathons: [hackathon(1, { prizes: { lines, total: "unknown" } })],
    });
    for (const text of [short, full]) {
      expect(text).toContain(
        "prizes: €3,000 1st place; €2,000 2nd place; €1,000 3rd place ·",
      );
      expect(text).not.toContain("prizes: unknown");
    }
  });

  it("keeps a stated total, and unknown when there are no lines", () => {
    const { short } = runGenerator({
      count: 1,
      hackathons: [
        hackathon(1, { prizes: { lines, total: "€6,000" } }),
        hackathon(2, { prizes: { lines: [], total: "unknown" } }),
      ],
    });
    expect(short).toContain("prizes: €6,000 ·");
    expect(short).not.toContain("€3,000 1st place");
    expect(short).toContain("prizes: unknown ·");
  });
});

// T6 / #509: the short AI summaries used to drop every trust qualification,
// so a consumer reading only llms.txt saw an unconditional offer.
describe("generate-llms trust qualifications (#509)", () => {
  const sample = [
    offer(1, 0, {
      slug: "z-ai-startups-program",
      title: "Z.ai Startups Program",
      provider: "Z AI (Zhipu AI)",
      category: "startup_program",
      amount: "Free API credits up to 1B tokens plus GLM volume pricing",
      review_status: "to-be-verified",
      verification: "social_proof",
      signup: "required",
      verified_date: "2026-09-30",
    }),
    offer(2, 0, {
      slug: "community-only",
      review_status: "unverified",
      verification: "unverified",
      signup: "none",
      verified_date: "2026-09-29",
    }),
  ];

  it("ends every short offer entry with review status, evidence, signup and last checked", () => {
    const { short } = runGenerator({ offers: sample });
    const lines = short
      .split("\n")
      .filter((line) => line.startsWith("- [") && line.includes("/offers/"));
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toMatch(/review_status=(verified|unverified|under-review|to-be-verified)/);
      expect(line).toMatch(/verification=(social_proof|unverified)/);
      expect(line).toMatch(/signup=(none|required)/);
      expect(line).toMatch(/last_checked=\d{4}-\d{2}-\d{2}/);
    }
    const zai = lines.find((line) => line.includes("z-ai-startups-program"));
    expect(zai).toContain("review_status=to-be-verified");
    expect(zai).toContain("verification=social_proof");
    expect(zai).toContain("signup=required");
    expect(zai).toContain("last_checked=2026-09-30");
    // The caution survives; the entry is never stated as unconditional.
    expect(zai).not.toContain("review_status=verified");
    expect(zai).toContain("Free API credits up to 1B tokens");

    const community = lines.find((line) => line.includes("community-only"));
    expect(community).toContain("review_status=unverified");
    expect(community).toContain("verification=unverified");
    expect(community).toContain("signup=none");
  });

  it("defines the four fields once, in a Trust labels section", () => {
    const { short } = runGenerator({ offers: sample });
    expect(short).toContain("## Trust labels");
    for (const field of [
      "review_status",
      "verification",
      "signup",
      "last_checked",
    ]) {
      expect(short).toContain(`\`${field}`);
    }
    for (const value of [
      "review_status=verified",
      "review_status=under-review",
      "review_status=unverified",
      "review_status=to-be-verified",
      "verification=social_proof",
      "verification=unverified",
      "signup=none",
      "signup=required",
    ]) {
      expect(short).toContain(`\`${value}\``);
    }
    // Two independent axes, and no claim attempt implied by either.
    expect(short).toMatch(/independent/i);
    expect(short).toMatch(/enrollment deadline/i);
  });

  it("links the long-form export descriptively", () => {
    const { short } = runGenerator({ offers: sample });
    expect(short).toContain(
      "- [Full export](https://freetokens.custats.info/llms-full.txt):",
    );
    expect(short).toMatch(/llms-full\.txt\):.*summary/i);
  });

  it("labels exported checked dates Last checked, never Verified", () => {
    const { full } = runGenerator({ offers: sample });
    expect(full).toContain("- Last checked: 2026-09-30 — review_status=to-be-verified");
    expect(full).not.toContain("- Verified:");
    expect(full).toContain("- Last checked: 2026-09-29 — review_status=unverified");
    // Enrollment deadline is stated separately from credit validity.
    expect(full).toMatch(/enrollment deadline/i);
    expect(full).toMatch(/not how long the credits stay valid/i);
  });

  it("passes an unknown review_status through raw instead of promoting it", () => {
    const { short, full } = runGenerator({
      offers: [offer(3, 0, { review_status: "published" })],
    });
    const entry = short
      .split("\n")
      .find((line) => line.includes("/offers/test-offer-3.html"));
    expect(entry).toContain("review_status=published");
    expect(entry).not.toContain("review_status=verified");
    expect(full).toContain("review_status=published");
    expect(full).not.toMatch(
      /- Last checked: \d{4}-\d{2}-\d{2} — review_status=verified/,
    );
  });
});

describe("generate-llms ambassador programs (#918)", () => {
  it("carries the category and a requirements line only for ambassador offers", () => {
    const { full } = runGenerator({
      offers: [
        offer(1, 0, { slug: "amb", category: "ambassador" }),
        offer(2, 0, { slug: "plain" }),
      ],
    });
    const block = (slug) => {
      const start = full.indexOf(`/offers/${slug}.html`);
      const head = full.lastIndexOf("\n### ", start);
      const end = full.indexOf("\n### ", start);
      return full.slice(head, end === -1 ? undefined : end);
    };
    const amb = block("amb");
    expect(amb).toContain("- Category: ambassador");
    expect(amb).toMatch(
      /- Requirements: apply, get selected, then create the content or community work/,
    );
    expect(block("plain")).not.toContain("- Requirements:");
  });
});
