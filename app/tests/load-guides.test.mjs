import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  REASON_COMMUNITY,
  REASON_FALLBACK,
  REASON_LISTED_DATE,
  buildEndedLog,
  buildStartupStack,
  defaultLayersPath,
  eligibilityGist,
  endedReason,
  isGated,
  isPaused,
  loadLayers,
  parseEndedReason,
  parseLayersText,
  statedCreditUsd,
} from "../scripts/load-guides.mjs";

// Guide pages (#1016). Every date below derives from TODAY, never the clock.
const TODAY = "2026-06-30";
const daysAgo = (n) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000)
    .toISOString()
    .slice(0, 10);

const LAYERS = parseLayersText(
  "cloud:\n  - Acme Cloud\nmodels:\n  - Modelco # note\nambassadors:\n  - modelco-ambassador\nexclude:\n  - nonprofit-grant\n",
  "layers.yaml",
);

function offer(slug, overrides = {}) {
  return {
    slug,
    title: slug,
    provider: "Acme Cloud",
    category: "startup_program",
    amount: "$1,000 in credits",
    expiry_date: null,
    verified_date: TODAY,
    verification: "social_proof",
    status: "active",
    ...overrides,
  };
}

describe("statedCreditUsd", () => {
  it.each([
    ["Up to $350K in credits for 1 year (tiers $10K / $100K / $350K)", 350_000],
    ["Minimum 5,000 and up to USD150,000 cash credits voucher", 150_000],
    ["self-funded: start with $1,000, up to $5,000; pre-Series B: up to $200,000; usable on X", 200_000],
    ["$2,000 in Merge Gateway (LLM routing) credits for approved startups", 2_000],
    ["Up to $15K / $30K / $50K free platform credits by funding tier", 50_000],
    ["Up to $1,000 (raised Seed) or up to $10,000 (raised Series A) in database credits", 10_000],
    ["$1,500 per month in free credits for 12 months", 1_500],
    ["$1.5M in credits", 1_500_000],
  ])("counts the largest stated credit: %s", (amount, usd) => {
    expect(statedCreditUsd(amount)).toBe(usd);
  });

  it.each([
    ["6 months of the Pro plan ($249/month) free for startups with at least $100K in VC funding"],
    ["Free API credits (dollar amount not published)"],
    ["€10,000 free cloud credits over 12 months"],
    ["Startups under $5M raised; amount not stated"],
    ["12 months free, $5,500+ advertised value"],
    ["Up to $22.5K nominal value: three months of subscriptions"],
    ["1B free tokens"],
  ])("never guesses from other money: %s", (amount) => {
    expect(statedCreditUsd(amount)).toBeNull();
  });

  it("leaves out credit that must be bought or matched", () => {
    expect(
      statedCreditUsd("$15K in Devin credits on approval + up to $50K in matching grants ($65K total)"),
    ).toBe(15_000);
    expect(
      statedCreditUsd(
        "Up to $1,000 in free credits; a top-up of $2,500 or more matched in credits, up to $30,000",
      ),
    ).toBe(1_000);
    expect(
      statedCreditUsd("$1,000 free credits (Growth is $25K bonus credits with a $50K commit)"),
    ).toBe(1_000);
  });
});

describe("buildStartupStack", () => {
  const index = (offers) => ({ offers });
  const all = (stack) => stack.layers.flatMap((l) => l.offers);

  it("sums only live startup programs that state a US dollar credit", () => {
    const stack = buildStartupStack(
      index([
        offer("a", { amount: "Up to $5,000 in credits" }),
        offer("b", { amount: "$250 in API credits", provider: "Modelco" }),
        offer("no-amount", { amount: "Free credits, amount not stated" }),
        offer("expired", { status: "expired", amount: "$9,000 in credits" }),
        offer("paused", { amount: "$700 in credits; no new applications accepted" }),
        offer("nonprofit-grant", { amount: "$2,000 in credits" }),
        offer("coding", { category: "coding", amount: "$400 in credits" }),
        offer("modelco-ambassador", { category: "ambassador", provider: "Modelco", amount: "$100 in credits" }),
        offer("other-ambassador", { category: "ambassador" }),
        offer("shared", { listing_type: "community", amount: "$800 in credits" }),
      ]),
      {},
      LAYERS,
    );
    expect(stack.total_usd).toBe(5_250);
    expect(stack.counted).toBe(2);
    expect(stack.programs).toBe(4);
    expect(all(stack).map((o) => o.slug).sort()).toEqual([
      "a", "b", "modelco-ambassador", "no-amount", "paused",
    ]);
  });

  it("groups by provider and keeps an unlisted provider under other", () => {
    const stack = buildStartupStack(
      index([offer("a"), offer("new", { provider: "Newco" })]),
      {},
      LAYERS,
    );
    expect(stack.layers.map((l) => [l.id, l.offers.map((o) => o.slug)])).toEqual([
      ["cloud", ["a"]],
      ["other", ["new"]],
    ]);
  });

  it("puts open programs first, then gated, ambassador and paused ones", () => {
    const stack = buildStartupStack(
      index([
        offer("paused", { amount: "$9,000 in credits; new applications paused" }),
        offer("modelco-ambassador", { category: "ambassador" }),
        offer("gated", { amount: "$8,000 in credits for accelerator members" }),
        offer("small", { amount: "$10 in credits" }),
        offer("big", { amount: "$20 in credits" }),
      ]),
      {},
      LAYERS,
    );
    expect(all(stack).map((o) => o.slug)).toEqual([
      "big", "small", "gated", "modelco-ambassador", "paused",
    ]);
  });
});

// The committed overrides against the amounts they were written for, so the
// cases stay fixed when an offer later changes or ends.
describe("committed overrides", () => {
  const offersDir = path.resolve(import.meta.dirname, "..", "..", "offers");
  const build = async (offers) => {
    const layers = await loadLayers(defaultLayersPath(offersDir));
    const stack = buildStartupStack({ offers }, {}, layers);
    return { stack, rows: stack.layers.flatMap((l) => l.offers) };
  };

  it.each([
    ["exa-startup-program", "Up to $15,000 in Exa API credits for eligible startups; $2.5k starting credits on approval plus a 1:1 reload match up to $5,000, or $5k starting plus a match up to $10k with a partner code", 5_000],
    ["ionos-cloud-startup-program", "SPARK: up to $5,000 in credits for 12 months; ACCELERATE: up to $100,000 for up to 24 months (first $10,000 applied in full, then 50% of each further invoice)", 10_000],
    ["gmi-cloud-scale-startup-program", "Up to $40K+ in structured credits for accepted AI-native startups: $500 MaaS credits on acceptance, 1:1 credit matching up to $4,500, plus partner credits", 500],
  ])("counts only the granted part of %s", async (slug, amount, usd) => {
    expect(statedCreditUsd(amount)).toBeGreaterThan(usd);
    const { stack, rows } = await build([offer(slug, { amount })]);
    expect(rows[0].usd).toBe(usd);
    expect(stack.total_usd).toBe(usd);
    const paused = await build([
      offer(slug, { amount: `${amount}; no new applications` }),
    ]);
    expect(paused.stack.total_usd).toBe(0);
  });

  it("lists RunPod and fal as open despite their wording, and gates OpenRouter", async () => {
    const amount = "$1,000 in credits (VC backing or partner referral)";
    expect(isGated(amount)).toBe(true);
    const slugs = ["runpod-startup-starter-tier", "fal-startup-program", "openrouter-for-startups"];
    const { rows } = await build(slugs.map((slug) => offer(slug, { amount })));
    expect(rows.map((o) => o.gated)).toEqual([false, false, true]);
  });

  it("gates the AWS $200K tier and ranks AWS by its self-funded tier", async () => {
    const { rows } = await build([
      offer("aws-activate-credits", {
        amount: "Activate Founders (self-funded): start with $1,000, up to $5,000; Activate Portfolio (pre-Series B): up to $200,000",
      }),
      offer("bigger", { amount: "$6,000 in credits" }),
      offer("smaller", { amount: "$4,000 in credits" }),
      offer("backed", { amount: "$9,000 in credits for accelerator members" }),
    ]);
    expect(rows.map((o) => o.slug)).toEqual([
      "bigger", "aws-activate-credits", "smaller", "backed",
    ]);
    expect(rows[1]).toMatchObject({ gated: true, usd: 200_000, open_usd: 5_000 });
  });

  it("names only offers that exist", async () => {
    const layers = await loadLayers(defaultLayersPath(offersDir));
    const slugs = [
      ...layers.gated, ...layers.open,
      ...Object.keys(layers.counted_usd), ...Object.keys(layers.open_tier_usd),
    ];
    expect(slugs.filter((s) => !existsSync(path.join(offersDir, `${s}.yaml`)))).toEqual([]);
  });
});

describe("eligibility and gating", () => {
  it("quotes the eligibility step, then the summary, else nothing", () => {
    expect(
      eligibilityGist({ claim_steps: ["Sign up.", "Confirm eligibility: under 5 years old."] }),
    ).toBe("Under 5 years old.");
    expect(
      eligibilityGist({
        summary: "Acme gives credits. Applicants must be incorporated.",
        claim_steps: ["Sign up.", "Check your balance before the credits end."],
      }),
    ).toBe("Applicants must be incorporated.");
    expect(eligibilityGist({ claim_steps: ["Sign up."] })).toBeNull();
    expect(eligibilityGist(undefined)).toBeNull();
  });

  it("tells a backer requirement from a funding cap", () => {
    expect(isGated("requires a referral from a VC partner")).toBe(true);
    expect(isGated("for NVIDIA Inception members")).toBe(true);
    expect(isGated("founded within 2 years, under $5M VC raised")).toBe(false);
    expect(isPaused("current cohort full and no new applications accepted")).toBe(true);
    expect(isPaused("application required")).toBe(false);
  });
});

describe("parseLayersText", () => {
  it("rejects an unknown section, a stray item and a duplicate", () => {
    expect(() => parseLayersText("clouds:\n", "f")).toThrow(/f:1/);
    expect(() => parseLayersText("- Acme\n", "f")).toThrow(/outside a section/);
    expect(() => parseLayersText("cloud:\n- A\nmodels:\n- A\n", "f")).toThrow(/f:4.*twice/);
  });

  it("reads dollar overrides and rejects anything but slug: dollars", () => {
    const parsed = parseLayersText("counted_usd:\n  acme: 500 # granted\nopen:\n  - acme\n", "f");
    expect(parsed.counted_usd).toEqual({ acme: 500 });
    expect(parsed.open).toEqual(["acme"]);
    expect(() => parseLayersText("counted_usd:\n  acme: $500\n", "f")).toThrow(/f:2.*whole US dollars/);
    expect(() => parseLayersText("counted_usd:\n  - acme\n", "f")).toThrow(/f:2/);
    expect(() => parseLayersText("counted_usd:\n  a: 5\n  a: 6\n", "f")).toThrow(/f:3.*twice/);
    expect(() => parseLayersText("gated:\n- a\nopen:\n- a\n", "f")).toThrow(/f:4.*twice/);
  });

  it("parses the committed config", async () => {
    const layers = await loadLayers(
      defaultLayersPath(path.resolve(import.meta.dirname, "..", "..", "offers")),
    );
    expect(layers.cloud).toContain("Amazon Web Services");
    expect(layers.data).toContain("Zilliz");
  });
});

describe("parseEndedReason", () => {
  it.each([
    ["# Ended: rechecked, the page lists no free plan (#9). More text.\n# No end date was published.", "Rechecked, the page lists no free plan."],
    ["# 2026-05-01 re-check: EXPIRED. The gateway no longer\n# serves it. Extra.", "The gateway no longer serves it."],
    ["# 2026-05-02: EXPIRED (#649, approved). Still no Free plan.", "Still no Free plan."],
    ['# ENDED 2026-05-03: Acme said : "We ran out. It is over." expiry_date set to that.', 'Acme said: "We ran out. It is over."'],
  ])("reads %s", (text, reason) => {
    expect(parseEndedReason(`# Hunted\n${text}\ntitle: X\n`)).toBe(reason);
  });

  it("ignores comments that only mention an end", () => {
    expect(
      parseEndedReason(
        "# History: an earlier promo ended in May.\n# expiry_date is the day of the check.\ntitle: Ended: not a comment\n",
      ),
    ).toBeNull();
  });
});

describe("buildEndedLog", () => {
  const ended = (slug, days, overrides = {}) =>
    offer(slug, {
      status: "expired",
      expiry_date: daysAgo(days),
      verified_date: daysAgo(days),
      ...overrides,
    });

  it("keeps 60 days newest first and counts the last 30", () => {
    const log = buildEndedLog(
      {
        offers: [
          ended("d61", 61), ended("d60", 60), ended("d31", 31),
          ended("d30", 30), ended("d1-b", 1), ended("d1-a", 1),
          offer("live"),
          offer("unconfirmed", { verification: "unverified" }),
          offer("shared", { listing_type: "community" }),
        ],
      },
      { d31: "The page is gone." },
      TODAY,
    );
    expect(log.offers.map((o) => o.slug)).toEqual(["d1-a", "d1-b", "d30", "d31", "d60"]);
    expect(log.pulled_30d).toBe(3);
    expect(log.rechecked).toBe(1);
    expect(log.offers[3].reason).toBe("The page is gone.");
    expect(log.offers[4].reason).toBe(REASON_FALLBACK);
  });

  it("claims a listed end date only when the offer had one", () => {
    const base = { title: "T", amount: "Free", expiry_date: "2026-05-30", verified_date: "2026-05-30" };
    expect(endedReason(base)).toBe(REASON_FALLBACK);
    expect(endedReason({ ...base, verified_date: "2026-05-20" })).toBe(REASON_LISTED_DATE);
    expect(endedReason({ ...base, amount: "Free through May 30, 2026" })).toBe(REASON_LISTED_DATE);
    expect(endedReason({ ...base, amount: "Free through May 3" })).toBe(REASON_FALLBACK);
    expect(endedReason({ ...base, listing_type: "community" })).toBe(REASON_COMMUNITY);
  });
});
