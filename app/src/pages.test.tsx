import { afterEach, describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { fireEvent, render, waitFor } from "@testing-library/react";
import ArchivePage from "./components/ArchivePage";
import HomePage from "./components/HomePage";
import PrivacyPage from "./components/PrivacyPage";
import AboutPage from "./components/AboutPage";
import OfferDetailPage from "./components/OfferDetailPage";
import {
  FILTER_DIMENSIONS,
  configureAnalytics,
  resetAnalyticsForTests,
} from "./lib/analytics";
import {
  activeOffers,
  humanDate,
  LAST_CHECKED,
  SIGNUP_LABELS,
  VERIFICATION_LABELS,
  REVIEW_STATUS_LABELS,
  expiredOffers,
  type OffersIndex,
} from "./lib/offers";
import indexData from "./data/offers.json";
import { REVIEW_STATUS } from "../scripts/trust-vocabulary.mjs";
import { DEFAULT_BASE_URL } from "./lib/site";
import { PAGE_SIZE } from "./lib/pagination";

const PUBLIC_DIR = path.resolve(import.meta.dirname, "../public");

const index = indexData as OffersIndex;

type OfferEntry = OffersIndex["offers"][number];

function offer(overrides: Partial<OfferEntry> = {}): OfferEntry {
  return {
    slug: "example-offer",
    title: "Example Offer",
    provider: "Example Co",
    category: "coding",
    amount: "$10 credits",
    expiry_date: null,
    source_url: "https://example.com/offer",
    verified_date: "2026-08-01",
    verification: "social_proof",
    review_status: "unverified",
    signup: "none",
    status: "active",
    ...overrides,
  };
}

type BreadcrumbJson = {
  "@type": string;
  itemListElement: { position: number; name: string; item: string }[];
};

function breadcrumbJson(markup: string): BreadcrumbJson {
  const marker = '<script type="application/ld+json">';
  let cursor = 0;
  while (true) {
    const start = markup.indexOf(marker, cursor);
    if (start < 0) break;
    const end = markup.indexOf("</script>", start);
    if (end < 0) break;
    const parsed = JSON.parse(
      markup.slice(start + marker.length, end),
    ) as BreadcrumbJson;
    if (parsed["@type"] === "BreadcrumbList") return parsed;
    cursor = end + "</script>".length;
  }
  throw new Error("missing breadcrumb JSON-LD");
}

function allJsonLd(markup: string): Record<string, unknown>[] {
  const marker = '<script type="application/ld+json">';
  const blocks: Record<string, unknown>[] = [];
  let cursor = 0;
  while (true) {
    const start = markup.indexOf(marker, cursor);
    if (start < 0) break;
    const end = markup.indexOf("</script>", start);
    if (end < 0) break;
    const raw = markup.slice(start + marker.length, end);
    // Attacker-influenced strings must never break out of the script element.
    expect(raw).not.toContain("</script>");
    blocks.push(JSON.parse(raw) as Record<string, unknown>);
    cursor = end + "</script>".length;
  }
  return blocks;
}

function graphNodeTypes(markup: string): unknown[] {
  const types: unknown[] = [];
  for (const block of allJsonLd(markup)) {
    if (Array.isArray(block["@graph"])) {
      for (const node of block["@graph"] as Record<string, unknown>[])
        types.push(node["@type"]);
    } else {
      types.push(block["@type"]);
    }
  }
  return types;
}

function breadcrumbLabels(markup: string): string[] {
  const document = new DOMParser().parseFromString(markup, "text/html");
  const nav = document.querySelector('nav[aria-label="Breadcrumb"]');
  if (!nav) throw new Error("missing breadcrumb nav");
  return [...nav.querySelectorAll('a, [aria-current="page"]')].map(
    (element) => element.textContent?.trim() ?? "",
  );
}

describe("SSR breadcrumbs (#208)", () => {
  it("keeps the visible trail and JSON-LD in the same order at every required depth", () => {
    const pages = [
      {
        markup: renderToStaticMarkup(
          <ArchivePage index={index} baseUrl={DEFAULT_BASE_URL} />,
        ),
        names: ["Offers", "Archive"],
        href: "./index.html",
        urls: [`${DEFAULT_BASE_URL}/`, `${DEFAULT_BASE_URL}/archive.html`],
      },
      {
        markup: renderToStaticMarkup(
          <PrivacyPage baseUrl={DEFAULT_BASE_URL} />,
        ),
        names: ["Offers", "Privacy"],
        href: "./index.html",
        urls: [`${DEFAULT_BASE_URL}/`, `${DEFAULT_BASE_URL}/privacy.html`],
      },
      {
        markup: renderToStaticMarkup(
          <AboutPage index={index} baseUrl={DEFAULT_BASE_URL} />,
        ),
        names: ["Offers", "About"],
        href: "./index.html",
        urls: [`${DEFAULT_BASE_URL}/`, `${DEFAULT_BASE_URL}/about.html`],
      },
      {
        markup: renderToStaticMarkup(
          <OfferDetailPage
            index={index}
            slug={index.offers[0].slug}
            baseUrl={DEFAULT_BASE_URL}
          />,
        ),
        names: ["Offers", index.offers[0].title],
        href: "../index.html",
        urls: [
          `${DEFAULT_BASE_URL}/`,
          `${DEFAULT_BASE_URL}/offers/${index.offers[0].slug}.html`,
        ],
      },
    ];

    for (const page of pages) {
      const document = new DOMParser().parseFromString(
        page.markup,
        "text/html",
      );
      const nav = document.querySelector('nav[aria-label="Breadcrumb"]');
      expect(nav).not.toBeNull();
      expect(breadcrumbLabels(page.markup)).toEqual(page.names);
      expect(nav?.querySelector(`a[href="${page.href}"]`)).not.toBeNull();
      expect(nav?.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
      expect(nav?.querySelector('[aria-current="page"]')?.tagName).toBe("SPAN");

      const data = breadcrumbJson(page.markup);
      expect(data["@type"]).toBe("BreadcrumbList");
      expect(data.itemListElement.map((item) => item.name)).toEqual(page.names);
      expect(data.itemListElement.map((item) => item.position)).toEqual([1, 2]);
      expect(data.itemListElement.map((item) => item.item)).toEqual(page.urls);
    }
  });

  it("renders empty breadcrumbs on home (JSON-LD only, no self-link)", () => {
    const markup = renderToStaticMarkup(<HomePage index={index} />);
    const document = new DOMParser().parseFromString(markup, "text/html");
    // Breadcrumbs component renders for JSON-LD but with zero items (no self-link)
    const nav = document.querySelector('nav[aria-label="Breadcrumb"]');
    expect(nav).not.toBeNull();
    expect(nav!.querySelectorAll("li").length).toBe(0);
    expect(markup).toContain('"@type":"BreadcrumbList"');
  });

  it("serializes offer titles safely while keeping the JSON-LD parseable", () => {
    const title = 'Quote " & </script><script>alert(1)</script>';
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer({ slug: "special-offer", title })] }}
        slug="special-offer"
        details={{}}
        baseUrl="https://example.test/freetokens/"
      />,
    );
    const marker = '<script type="application/ld+json">';
    // OfferDetail now emits breadcrumb + site structured data (Organization/WebSite/TechArticle/Offer)
    expect(markup.split(marker)).toHaveLength(3);
    // Every block must parse and stay inside its script element — including the
    // @graph block carrying the attacker-influenced title/summary.
    const blocks = allJsonLd(markup);
    expect(blocks).toHaveLength(2);
    const graph = blocks.map((b) => b["@graph"]).find(Array.isArray) as Record<
      string,
      unknown
    >[];
    const article = graph.find((n) => n["@type"] === "TechArticle");
    expect(article?.headline).toBe(title);
    const offerNode = graph.find((n) => n["@type"] === "Offer");
    expect(offerNode?.name).toBe(title);
    expect(breadcrumbJson(markup).itemListElement[1]).toEqual({
      "@type": "ListItem",
      position: 2,
      name: title,
      item: "https://example.test/freetokens/offers/special-offer.html",
    });
    expect(breadcrumbLabels(markup)).toEqual(["Offers", title]);
  });

  it("renders a deterministic breadcrumb for an unknown detail slug", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={index}
        slug="no-such-offer"
        baseUrl={DEFAULT_BASE_URL}
      />,
    );
    expect(breadcrumbLabels(markup)).toEqual(["Offers", "Offer not found"]);
    expect(breadcrumbJson(markup).itemListElement[1].item).toBe(
      `${DEFAULT_BASE_URL}/offers/no-such-offer.html`,
    );
    // Soft-404 state carries no Article markup — org+site graph only.
    expect(graphNodeTypes(markup)).not.toContain("TechArticle");
  });
});

describe("ArchivePage (#26 parity)", () => {
  it("orders expired offers newest-expiration-first with slug tiebreak", () => {
    const fixture = {
      ...index,
      offers: [
        offer({
          slug: "b-old",
          expiry_date: "2026-01-01",
          status: "expired" as const,
        }),
        offer({
          slug: "a-tie",
          expiry_date: "2026-06-01",
          status: "expired" as const,
        }),
        offer({
          slug: "z-tie",
          expiry_date: "2026-06-01",
          status: "expired" as const,
        }),
        offer({ slug: "live", status: "active" as const }),
      ],
    };
    // reverse=True in build.py sorts slugs DESCENDING within one expiry date.
    expect(expiredOffers(fixture).map((o) => o.slug)).toEqual([
      "z-tie",
      "a-tie",
      "b-old",
    ]);
  });

  it("renders the empty state when nothing has expired", () => {
    const emptyIndex: OffersIndex = {
      ...index,
      offers: index.offers.filter((o) => o.status !== "expired"),
      expired_count: 0,
      active_count: index.offers.filter((o) => o.status !== "expired").length,
    };
    const markup = renderToStaticMarkup(<ArchivePage index={emptyIndex} />);
    expect(markup).toContain("The archive is empty");
    expect(markup).toContain('class="glyph"');
    expect(markup).toContain('href="./index.html"');
    expect(markup).not.toContain('id="ft-archive-grid"');
    expect(markup).not.toContain("Skip the offer list");
  });

  it("renders archived cards with the Expired badge and a retained detail link", () => {
    const fixture = {
      ...index,
      offers: [
        offer({
          slug: "gone",
          expiry_date: "2026-01-15",
          status: "expired" as const,
        }),
      ],
    };
    const markup = renderToStaticMarkup(<ArchivePage index={fixture} />);
    expect(markup).toContain('id="ft-archive-grid"');
    // Archive uses OfferRow: data-expiry attribute + status span with expiry
    expect(markup).toContain('data-expiry="2026-01-15"');
    expect(markup).toContain('href="offers/gone.html"');
    expect(markup).toMatch(/ends <time [Dd]ate[Tt]ime="2026-01-15">/);
    expect(markup).toContain("Skip the offer list");
    // OfferRow uses .r-details link instead of .detail-btn
    expect(markup).toContain('class="r-details"');
    // Ended offers get no apply-prompt link (#625).
    expect(markup).not.toContain("#apply-prompt");
  });

  it("archive tags are interactive buttons, not inert links", () => {
    const fixture = {
      ...index,
      offers: [
        offer({
          slug: "gone",
          expiry_date: "2026-01-15",
          status: "expired" as const,
        }),
      ],
    };
    const markup = renderToStaticMarkup(<ArchivePage index={fixture} />);
    // Archive now uses OfferRow: tags are buttons, not links
    expect(markup).toContain('type="button"');
    expect(markup).toContain(
      'class="badge badge-category badge-category-coding"',
    );
    expect(markup).toContain(
      'class="badge badge-verification badge-verification-social_proof"',
    );
    expect(markup).toContain('class="badge badge-signup badge-signup-none"');
    expect(markup).toContain('data-ft-tag="category"');
    expect(markup).toContain('data-ft-tag="verification"');
    expect(markup).toContain('data-ft-tag="signup"');
    // OfferRow uses "Filter by" aria-labels, not "See offers tagged"
    expect(markup).toContain('aria-label="Filter by Coding"');
    expect(markup).not.toContain('aria-label="Filter by hand-verified"');
    expect(markup).toContain(
      `aria-label="Filter by ${VERIFICATION_LABELS.social_proof}"`,
    );
    expect(markup).toContain('aria-label="Filter by no sign-up"');
  });
});

describe("archive layout at 320 px (#129)", () => {
  const css = readFileSync(
    path.resolve(import.meta.dirname, "styles/python-parity.css"),
    "utf8",
  );

  it("lets the ledger rows collapse to the wrap width instead of overflowing", () => {
    // The row's fixed rail folds back inline before it can squeeze the
    // title. The 24rem rank-gutter rule is gone with the rank counter — the
    // row is a single-column card now, so there is no gutter left to narrow.
    expect(css).toMatch(/\.grid \{[^}]*display:\s*block/s);
    expect(css).toMatch(/\.grid \{[^}]*min-width:\s*0/s);
    expect(css).toMatch(
      /@media \(max-width: 48rem\) \{\s*\.card \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/s,
    );
    expect(css).toMatch(
      /\.grid > li \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/s,
    );
    expect(css).toMatch(/\.card-title \{[^}]*overflow-wrap:\s*anywhere/s);
    expect(css).toMatch(/\.r-amount \{[^}]*overflow-wrap:\s*anywhere/s);
    expect(css).toMatch(/\.row-eyebrow \{[^}]*flex-wrap:\s*wrap/s);
    expect(css).toMatch(/\.wrap \{[^}]*padding:\s*clamp\(0\.9rem/s);
    expect(css).toMatch(
      /\[data-page="archive"\] \.empty \{\s*animation:\s*none/s,
    );
    expect(css).toMatch(/\.breadcrumbs-list \{[^}]*flex-wrap:\s*wrap/s);
    expect(css).toMatch(
      /\.breadcrumbs-list li \{[^}]*overflow-wrap:\s*anywhere/s,
    );
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*\.breadcrumbs a \{[^}]*display:\s*inline-flex[^}]*align-items:\s*center[^}]*min-height:\s*44px/s,
    );
  });

  it("styles the row detail link as a real tap target on coarse pointers", () => {
    // Every width (#930): phones show the Details pill too now.
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*\.r-details \{[^}]*min-height:\s*44px/,
    );
  });

  it("keeps Details on phone rows and wraps the actions as one group (#930)", () => {
    const phone = css
      .match(/@media \(max-width: 48rem\) \{[\s\S]*?\n\}/g)
      ?.find((block) => /\.card \{[^}]*grid-template-columns/.test(block));
    expect(phone).toBeDefined();
    expect(phone).not.toMatch(/\.r-details \{[^}]*display:\s*none/);
    expect(phone).not.toMatch(/\.r-actions::before/);
    expect(phone).toMatch(/\.r-actions \{[^}]*display:\s*inline-flex/);
    // The gap before the actions trails the facts, so a wrapped group
    // starts flush left with no indent and no dot.
    expect(phone).toMatch(/\.r-vfd \{[^}]*margin-inline-end:\s*0?\.\d+rem/);
    expect(phone).toMatch(/\.r-actions \{[^}]*margin:\s*0;/);
    expect(phone).not.toMatch(/\.r-actions \{[^}]*margin-(inline-start|left)/);
    expect(css).not.toMatch(/\.deal-card \.r-actions \{[^}]*display:\s*none/);
  });

  it("wraps the category chips on phones instead of a hidden scroll lane (#930)", () => {
    expect(css).not.toMatch(/\.toolbar > \.chips \{[^}]*overflow-x:\s*auto/);
    expect(css).not.toMatch(/\.toolbar > \.chips \{[^}]*flex-wrap:\s*nowrap/);
    expect(css).toMatch(
      /\.toolbar > \.field-sort \+ \.chips \{[^}]*flex:\s*1 1 100%/,
    );
    // Slimmer phone chips (three rows at 390 px) keep a 44px-wide floor.
    expect(css).toMatch(/\.toolbar \.chip \{[^}]*min-width:\s*44px/);
  });

  it("never breaks a sibling-product domain mid-word (#930)", () => {
    expect(css).toMatch(/\.custats-banner a \{[^}]*white-space:\s*nowrap/);
    expect(css).not.toMatch(/\.custats-banner a \{[^}]*overflow-wrap:\s*anywhere/);
  });

  it("paints breadcrumb separators at the shared readable ink and keeps them with their crumb (#930)", () => {
    expect(css).not.toMatch(
      /\.breadcrumbs-separator \{[^}]*color:\s*var\(--hairline\)/,
    );
    expect(css).toMatch(/\.breadcrumbs-list li \{[^}]*display:\s*flex/);
    expect(css).toMatch(/\.breadcrumbs-separator \{[^}]*flex:\s*none/);
  });

  it("draws status-line separators only between items, clipping a line-start one (#930)", () => {
    expect(css).toMatch(
      /\.od-status-item \+ \.od-status-item::before \{[^}]*content:\s*"·" \/ ""/,
    );
    // The separator fills the column gap to the item's left; the left clip
    // inset must sit inside that gap and short of its centre, so a
    // line-start dot is cut while the item's own box is not.
    const items = css.match(/\.od-status-items \{[^}]*\}/)?.[0] ?? "";
    const gap = Number(items.match(/gap:\s*[\d.]+rem\s+([\d.]+)rem/)?.[1]);
    const clipLeft = Number(
      items.match(/clip-path:\s*inset\([^)]*\s-?([\d.]+)rem\)/)?.[1],
    );
    const sep =
      css.match(/\.od-status-item \+ \.od-status-item::before \{[^}]*\}/)?.[0] ??
      "";
    expect(gap).toBeGreaterThan(0);
    expect(sep).toMatch(new RegExp(`left:\\s*-${gap}rem`));
    expect(sep).toMatch(new RegExp(`width:\\s*${gap}rem`));
    expect(clipLeft).toBeGreaterThan(0);
    expect(clipLeft).toBeLessThan(gap / 2);
    expect(sep).not.toMatch(/inset-block/);
    expect(css).not.toMatch(/\.od-statusline \.sep/);
  });

  it("styles the row apply-prompt link as a tap target on coarse pointers", () => {
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*\.r-apply \{[^}]*display:\s*inline-flex[^}]*min-height:\s*32px/s,
    );
  });
});

describe("OfferDetailPage (F2 shell, #123 / #128)", () => {
  it("server-renders real offer content for JS-off deep links", () => {
    // #791: an undated offer is live under any clock (CI also runs +400 days),
    // so the live-state assertions below cannot hit the ended state.
    const live = index.offers.find(
      (o) => o.expiry_date == null && o.status !== "expired",
    );
    expect(
      live,
      "index.json needs at least one live offer without expiry_date for this test",
    ).toBeDefined();
    // Unreachable after the expect above; only narrows the type for TypeScript.
    if (!live) return;
    const markup = renderToStaticMarkup(
      <OfferDetailPage index={index} slug={live.slug} />,
    );
    expect(markup).toContain(`<h1>${live.title}</h1>`);
    expect(markup).toContain(live.amount);
    expect(markup).toContain(`href="${live.source_url}"`);
    // Depth-1 chrome climbs back to site root.
    expect(markup).toContain('href="../index.html"');
  });

  it("shows the ended state instead of a claim CTA for expired offers", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer({ status: "expired" as const })] }}
        slug="example-offer"
        details={{}}
      />,
    );
    expect(markup).toContain("This offer ended");
    expect(markup).not.toContain('class="od-cta"');
  });

  it("prerenders the agent apply prompt for live offers only (#625)", () => {
    const live = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
        details={{}}
      />,
    );
    expect(live).toContain('id="apply-prompt"');
    expect(live).toContain("[YOUR FULL NAME]");
    const ended = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer({ status: "expired" as const })] }}
        slug="example-offer"
        details={{}}
      />,
    );
    expect(ended).not.toContain('id="apply-prompt"');
  });

  it("detail tags are links to a pre-filtered home, never inert buttons", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
        details={{}}
      />,
    );
    expect(markup).toContain('href="../index.html?category=coding"');
    expect(markup).toContain('href="../index.html?verification=social_proof"');
    expect(markup).toContain('href="../index.html?signup=none"');
    expect(markup).toContain('aria-label="See offers tagged Coding"');
    expect(markup).not.toContain(
      'aria-label="See offers tagged hand-verified"',
    );
    expect(markup).toContain(
      `aria-label="See offers tagged ${VERIFICATION_LABELS.social_proof}"`,
    );
    expect(markup).toContain('aria-label="See offers tagged no sign-up"');
    expect(markup).not.toMatch(/<button[^>]*data-ft-tag/);
  });

  it("renders a graceful not-found state for an unknown slug — never a blank page or throw", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage index={index} slug="no-such-offer" />,
    );
    expect(markup).toContain("Offer not found");
    expect(markup).toContain('href="../index.html"');
  });

  it("renders summary, claim steps, and social proof when details JSON is present", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
        details={{
          "example-offer": {
            summary: "A detailed summary of the example offer.",
            claim_steps: ["Open the provider page.", "Sign in and claim."],
            social_proof: [
              {
                type: "x",
                url: "https://x.com/ada/status/1",
                author: "Ada",
                handle: "@ada",
                text: "Live now.",
              },
              {
                type: "reddit",
                url: "https://www.reddit.com/r/LocalLLaMA/comments/abc/offer/",
                author: "u/ada",
                community: "r/LocalLLaMA",
                text: "Confirmed on the official page.",
              },
              {
                type: "screenshot",
                image: "assets/gmi-minimax-m3-curator-run.jpg",
                caption: "Curator run of the free model.",
              },
              {
                type: "link",
                url: "https://example.com/pricing",
                title: "Official pricing",
              },
            ],
          },
        }}
      />,
    );
    expect(markup).toContain('class="od-brief"');
    expect(markup).toContain("A detailed summary of the example offer.");
    expect(markup).toContain("Open the provider page.");
    expect(markup).toContain("Sign in and claim.");
    expect(markup).toContain('class="od-proof"');
    expect(markup).toContain("View post on X");
    expect(markup).toContain("View on Reddit");
    expect(markup).toContain('src="../assets/gmi-minimax-m3-curator-run.jpg"');
    expect(markup).toContain("Official pricing");
    expect(markup).toContain('class="share-copy"');
    expect(markup).not.toContain("offer_share");
    expect(markup).not.toContain("linkedin.com/sharing");
    expect(markup).not.toContain("twitter.com/intent/tweet");
    expect(markup).not.toContain("facebook.com/sharer");
    expect(markup).not.toContain("data-ft-share");
  });

  it("renders the summary card and fallback steps without details JSON — no layout break", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
        details={{}}
      />,
    );
    expect(markup).toContain('class="offer-detail"');
    expect(markup).toContain('class="od-hero"');
    expect(markup).toContain("<h1>Example Offer</h1>");
    expect(markup).toContain("$10 credits");
    expect(markup).toContain('class="od-cta"');
    expect(markup).toContain("Open the official offer page.");
    expect(markup).not.toContain('class="od-brief"');
    expect(markup).not.toContain('class="od-proof"');
  });

  it("renders a skimmable details table with every key fact (#110)", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{
          ...index,
          offers: [
            offer({
              provider: "Example Co",
              amount: "$10 credits",
              expiry_date: "2026-12-31",
              verification: "social_proof",
            }),
          ],
        }}
        slug="example-offer"
        details={{}}
      />,
    );
    expect(markup).toContain('class="od-table"');
    for (const label of [
      "Provider",
      "Amount",
      "Category",
      "Sign-up",
      "Ends",
      "Verification",
      "Review status",
      "Last checked",
    ]) {
      expect(markup).toContain(`<th scope="row">${label}</th>`);
    }
    // Values are scannable without reading prose.
    expect(markup).toMatch(
      /<th scope="row">Provider<\/th><td>Example Co<\/td>/,
    );
    expect(markup).toContain('<time dateTime="2026-12-31">');
    // No information is lost: the hero and status line stay intact.
    expect(markup).toContain('class="od-hero"');
    expect(markup).toContain("$10 credits");
  });

  it("details table shows the ongoing state for offers with no end date (#110)", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer({ expiry_date: null })] }}
        slug="example-offer"
        details={{}}
      />,
    );
    expect(markup).toContain("ongoing — no fixed end date");
  });

  it("keeps free-form summary prose below the details table (#110)", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
        details={{
          "example-offer": { summary: "Prose lives under the table." },
        }}
      />,
    );
    const tableAt = markup.indexOf('class="od-table"');
    // Visible prose lives in .od-summary; JSON-LD description also contains the text
    // so search for the visible element to avoid matching the head <script> block.
    const proseAt = markup.indexOf(
      '<p class="od-summary">Prose lives under the table.',
    );
    expect(tableAt).toBeGreaterThan(-1);
    expect(proseAt).toBeGreaterThan(tableAt);
  });

  it("marks the claim CTA as an outbound offer click for GoatCounter (#101)", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
        details={{}}
      />,
    );
    const cta = markup.match(/<a class="od-cta"[^>]*>/)?.[0] ?? "";
    expect(cta).toContain('data-ft-offer-id="example-offer"');
    expect(cta).toContain('data-ft-provider="Example Co"');
    expect(cta).toContain('data-ft-offer-category="coding"');
    expect(cta).toContain('data-ft-outbound="true"');
  });

  it("mounts the hidden traffic strip on every page when GoatCounter is configured (#250)", () => {
    configureAnalytics({ statsSite: "https://luongnv89.goatcounter.com" });
    const pages = [
      renderToStaticMarkup(<HomePage index={index} />),
      renderToStaticMarkup(<ArchivePage index={index} />),
      renderToStaticMarkup(<PrivacyPage />),
      renderToStaticMarkup(<AboutPage index={index} />),
      renderToStaticMarkup(
        <OfferDetailPage
          index={{ ...index, offers: [offer()] }}
          slug="example-offer"
        />,
      ),
    ];
    for (const markup of pages) {
      expect(markup).toContain('id="ft-traffic"');
      expect(markup).toContain('id="ft-traffic-total"');
      expect(markup).toContain("visits");
    }
  });

  it("shows no view count in prerendered markup — it is fetched live (#101)", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
        details={{}}
      />,
    );
    expect(markup).not.toContain("views");
  });

  it("fetches the live per-offer view count from GoatCounter at page load (#101)", async () => {
    configureAnalytics({ statsSite: "https://luongnv89.goatcounter.com" });
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        calls.push(String(url));
        return {
          ok: true,
          json: async () => ({ count: "42" }),
        } as Response;
      }),
    );
    try {
      render(
        <OfferDetailPage
          index={{ ...index, offers: [offer()] }}
          slug="example-offer"
          details={{}}
        />,
      );
      await waitFor(() => {
        expect(
          document
            .querySelector(".od-views")
            ?.textContent?.replace(/\s+/g, " ")
            .trim(),
        ).toBe("42 views");
      });
      const views = document.querySelector(".od-views");
      expect(views?.classList.contains("ft-stat")).toBe(true);
      expect(views?.querySelector("strong")?.textContent).toBe("42");
      expect(views?.querySelector(".ft-stat-label")?.textContent).toBe("views");
      expect(views?.closest(".od-hero-metrics")).not.toBeNull();
      expect(document.querySelector(".od-statusline .od-views")).toBeNull();
      expect(calls[0]).toBe(
        "https://luongnv89.goatcounter.com/counter/%2Foffers%2Fexample-offer.html.json",
      );
      expect(document.getElementById("ft-traffic")).not.toBeNull();
      expect(document.getElementById("ft-traffic-total")).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the detail page fully working when GoatCounter never answers (#101)", async () => {
    configureAnalytics({ statsSite: "https://luongnv89.goatcounter.com" });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("network blocked"))),
    );
    try {
      render(
        <OfferDetailPage
          index={{ ...index, offers: [offer()] }}
          slug="example-offer"
          details={{}}
        />,
      );
      await waitFor(() => {
        expect(vi.mocked(fetch)).toHaveBeenCalled();
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.querySelector(".od-views")).toBeNull();
      expect(document.querySelector(".od-cta")?.getAttribute("href")).toBe(
        "https://example.com/offer",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  afterEach(() => {
    resetAnalyticsForTests();
  });
});

describe("no-signup and verification honesty badges (#111)", () => {
  const css = readFileSync(
    path.resolve(import.meta.dirname, "styles/python-parity.css"),
    "utf8",
  );

  it("retains signup, verification, and review badges on detail surfaces", () => {
    const markup = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
        details={{}}
      />,
    );
    // The verification tag is now shown on both detail surfaces.
    expect((markup.match(/badge-signup-none\b/g) ?? []).length).toBe(2);
    expect(
      (markup.match(/badge-verification-social_proof\b/g) ?? []).length,
    ).toBe(2);
    expect(
      (markup.match(/badge-review-status-unverified\b/g) ?? []).length,
    ).toBe(2);
    expect(markup).toContain(">no sign-up</span>");
    expect(markup).toContain(`>${VERIFICATION_LABELS.social_proof}</span>`);
    expect(markup).toContain('<th scope="row">Verification</th>');
    expect(markup).toContain(`>${REVIEW_STATUS_LABELS.unverified}</span>`);
  });

  it("gives every verification state a pairwise-distinct label and CSS marker", () => {
    const labels = Object.values(VERIFICATION_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
    for (const value of Object.keys(VERIFICATION_LABELS)) {
      expect(css).toMatch(
        new RegExp(`\\.badge-verification-${value}\\s*\\{[^}]*--tag-hue:`),
      );
    }
  });

  it("marks no-sign-up distinctly from sign-up-required", () => {
    expect(SIGNUP_LABELS.none).not.toBe(SIGNUP_LABELS.required);
    expect(css).toMatch(/\.badge-signup-none\s*\{[^}]*--tag-hue:/);
    expect(css).toMatch(/\.badge-signup-required\s*\{[^}]*--tag-hue:/);
  });
});

describe("offer detail layout CSS (#128)", () => {
  const css = readFileSync(
    path.resolve(import.meta.dirname, "styles/python-parity.css"),
    "utf8",
  );

  it("ports the Python detail, checklist, proof, and copy-button rules", () => {
    expect(css).toMatch(/\.offer-detail \{/);
    expect(css).toMatch(/\.od-hero|\.offer-detail \.amount/);
    expect(css).toMatch(/\.claim-list \{/);
    expect(css).toMatch(/\.proof-card \{/);
    expect(css).toMatch(/\.share-copy \{/);
    expect(css).toMatch(/\.od-cta \{[^}]*min-height:\s*44px/s);
  });
});

describe("PrivacyPage (#132 shipped-analytics claims)", () => {
  const markup = renderToStaticMarkup(<PrivacyPage />);

  it("carries the policy sections with stable anchor ids", () => {
    for (const id of [
      "privacy-summary",
      "privacy-what-this-is",
      "privacy-analytics",
      "privacy-live-traffic",
      "privacy-consent",
      "privacy-local-data",
      "privacy-third-parties",
      "privacy-never",
      "privacy-choices",
      "privacy-changes",
    ]) {
      expect(markup).toContain(`id="${id}"`);
    }
  });

  it("marks the privacy footer link active", () => {
    expect(markup).toContain(
      '<a href="privacy.html" aria-current="page">Privacy policy</a>',
    );
  });

  it("wraps the policy in a main landmark with one h1", () => {
    expect(markup.match(/<main>/g)?.length).toBe(1);
    expect(markup.match(/<h1>/g)?.length).toBe(1);
    expect(markup).toContain("<h1>Privacy Policy</h1>");
    expect(markup.match(/<h2 /g)?.length).toBe(
      markup.match(/<section/g)?.length,
    );
  });

  it("states shipped claims and omits unshipped ones", () => {
    for (const claim of [
      "query_length",
      "anonymize_ip",
      "GoatCounter",
      "no cookies",
      "ft_ga_consent",
      "no date window",
      "four hours",
      "footer of every page",
      "all-time",
      "never</strong> collected",
      "zero tracking requests",
    ]) {
      expect(markup).toContain(claim);
    }
    for (const dim of FILTER_DIMENSIONS) {
      expect(markup).toContain(`<code>${dim}</code>`);
    }
    for (const absent of [
      "Google Fonts",
      "offer_share",
      "share button",
      "Share actions",
      "fonts.googleapis",
      "Built ",
      "exclusive-end",
      "90-day windows",
    ]) {
      expect(markup).not.toContain(absent);
    }
  });

  it("names every personal-state key and hosts export/import/erase (#141)", () => {
    for (const key of [
      "<code>ft_ga_consent</code>",
      "<code>ft-saved</code>",
      "<code>ft-dismissed</code>",
      "<code>ft-prefs</code>",
      "<code>ft-claim-&lt;offer&gt;</code>",
      "<code>ft-profile</code>",
    ]) {
      expect(markup).toContain(key);
    }
    // #625: the applicant profile has its own entry in the key list, and the
    // policy says where it lives and that it is never sent anywhere.
    expect(markup).toContain("<li><code>ft-profile</code>");
    expect(markup).toContain("never sent to this site, to analytics");
    // The policy states nothing stored locally is ever transmitted.
    expect(markup).toContain("never leaves your browser");
    expect(markup).toContain("never transmitted");
    // Export, import, and clear-all controls are present.
    expect(markup).toContain('id="ft-export-data"');
    expect(markup).toContain('id="ft-import-data"');
    expect(markup).toContain('id="ft-clear-data"');
    expect(markup).toContain("Export my data (JSON)");
    expect(markup).toContain("Clear all my local data");
    expect(markup).toContain('type="file"');
    expect(markup).toContain('aria-live="polite"');
  });
});

describe("page chrome landmarks and footer (#132)", () => {
  const home = renderToStaticMarkup(<HomePage index={index} />);
  const archive = renderToStaticMarkup(<ArchivePage index={index} />);
  const privacy = renderToStaticMarkup(<PrivacyPage />);
  const detail = renderToStaticMarkup(
    <OfferDetailPage index={index} slug={index.offers[0].slug} />,
  );

  it("links privacy from the footer on every route type", () => {
    expect(home).toContain('<a href="privacy.html">Privacy policy</a>');
    expect(archive).toContain('<a href="privacy.html">Privacy policy</a>');
    expect(privacy).toContain(
      '<a href="privacy.html" aria-current="page">Privacy policy</a>',
    );
    expect(detail).toContain('<a href="../privacy.html">Privacy policy</a>');
  });

  it("marks the archive footer link active and reachable from home empty-state copy", () => {
    expect(archive).toContain('href="archive.html" aria-current="page"');
    expect(home).toContain('href="archive.html"');
  });

  it("puts a main landmark and one h1 on every route type", () => {
    for (const markup of [home, archive, privacy, detail]) {
      expect(markup.match(/<main>/g)?.length).toBe(1);
      expect(markup.match(/<h1\b/g)?.length).toBe(1);
    }
  });

  it("renders the #106 mark in the footer without a Built date", () => {
    expect(home).toContain('src="./logo-mark.svg"');
    expect(detail).toContain('src="../logo-mark.svg"');
    expect(home).not.toContain("Built ");
    expect(privacy).not.toContain("Built ");
  });

  it("credits the logo-designer skill and links the brand showcase from every route", () => {
    for (const markup of [home, archive, privacy]) {
      expect(markup).toContain('class="foot-credit"');
      expect(markup).toContain(
        'href="https://github.com/luongnv89/skills/tree/main/skills/logo-designer"',
      );
      expect(markup).toContain('href="brand-showcase.html"');
    }
    expect(detail).toContain('href="../brand-showcase.html"');
  });
});

describe("shared header chrome (#112)", () => {
  const home = renderToStaticMarkup(<HomePage index={index} />);
  const archive = renderToStaticMarkup(<ArchivePage index={index} />);
  const privacy = renderToStaticMarkup(<PrivacyPage />);
  const detail = renderToStaticMarkup(
    <OfferDetailPage index={index} slug={index.offers[0].slug} />,
  );
  const routes: [string, string][] = [
    ["home", home],
    ["archive", archive],
    ["privacy", privacy],
    ["detail", detail],
  ];

  it("renders the same brand bar on every route, depth-aware", () => {
    for (const [, markup] of routes) {
      expect(markup).toContain('class="site-bar"');
      expect((markup.match(/class="site-brand"/g) ?? []).length).toBe(1);
      expect(markup).toContain('src="');
    }
    expect(home).toContain('class="site-brand"');
    expect(home).toContain('href="./index.html"');
    expect(detail).toContain('class="site-brand"');
    expect(detail).toContain('href="../index.html"');
  });

  it("keeps the wordmark and primary nav identical across routes", () => {
    for (const [, markup] of routes) {
      expect(markup).toContain(">Free AI Credits</");
      expect((markup.match(/class="site-nav"/g) ?? []).length).toBe(1);
      expect(markup).toContain('aria-label="Primary"');
      expect(markup).toContain(">Offers</a>");
      expect(markup).toContain(">Archive</a>");
      expect(markup).toContain(">About</a>");
      expect(markup).toContain(">Privacy</a>");
    }
  });

  it("marks the active route in the primary nav without losing the footer state", () => {
    expect(home).toContain(
      '<a href="./index.html" aria-current="page">Offers</a>',
    );
    expect(archive).toContain('href="archive.html" aria-current="page"');
    expect(privacy).toContain(
      '<a href="privacy.html" aria-current="page">Privacy</a>',
    );
    expect(detail).not.toMatch(
      /<a href="\.\.\/index\.html" aria-current="page">Offers<\/a>/,
    );
    // Footer active state is untouched by #112.
    expect(privacy).toContain(
      '<a href="privacy.html" aria-current="page">Privacy policy</a>',
    );
  });

  it("renders a clickable archive icon in the primary nav (#113)", () => {
    for (const [, markup] of routes) {
      const nav =
        markup.match(/<nav class="site-nav"[\s\S]*?<\/nav>/)?.[0] ?? "";
      expect(nav).toContain('class="nav-archive"');
      // The icon lives inside the archive anchor, so clicking it navigates
      // to the archive page and inherits the same hover/focus styles.
      expect(nav).toMatch(
        /<a class="nav-archive"[^>]*>\s*<svg[^>]*aria-hidden="true"[^>]*>[\s\S]*<\/svg>\s*Archive\s*<\/a>/,
      );
      // Accessible name contains the visible label "Archive" (WCAG 2.5.3).
      expect(nav).toContain('aria-label="Archive: expired offers"');
    }
  });

  it("still puts exactly one main landmark and one h1 per page", () => {
    for (const [, markup] of routes) {
      expect(markup.match(/<main>/g)?.length).toBe(1);
      expect(markup.match(/<h1\b/g)?.length).toBe(1);
    }
    expect(home).toContain('<h1 class="site-wordmark">Free AI Credits</h1>');
    expect(archive).toContain("<h1>Expired offer archive</h1>");
    expect(privacy).toContain("<h1>Privacy Policy</h1>");
  });
});

describe("brand assets (#106 / #132)", () => {
  it("copies declared SVG sizes into public chrome", () => {
    const expected: [string, string, string][] = [
      ["favicon.svg", 'width="16"', 'height="16"'],
      ["logo-mark.svg", 'width="64"', 'height="64"'],
      ["logo-icon.svg", 'width="512"', 'height="512"'],
      ["logo-full.svg", 'width="320"', 'height="72"'],
      ["logo-wordmark.svg", 'width="180"', 'height="40"'],
      ["logo-white.svg", 'width="320"', 'height="72"'],
      ["logo-black.svg", 'width="320"', 'height="72"'],
    ];
    for (const [file, w, h] of expected) {
      const svg = readFileSync(path.join(PUBLIC_DIR, file), "utf8");
      expect(svg).toContain(w);
      expect(svg).toContain(h);
    }
  });
});

// Masthead stats rail (#279 move visitor stats to the top, #280 highlight the
// data's last-updated time, #281 surface the total active-deal count). One
// strip under the header carries all three.
describe("masthead stats rail (#279 / #280 / #281)", () => {
  afterEach(() => {
    resetAnalyticsForTests();
    configureAnalytics({ statsSite: "" });
  });

  const home = () => renderToStaticMarkup(<HomePage index={index} />);

  it("renders the rail once, above the offer list (#279)", () => {
    const markup = home();
    expect(markup.match(/class="site-stats"/g)?.length).toBe(1);
    const railAt = markup.indexOf('class="site-stats"');
    const headerAt = markup.indexOf('class="site-bar"');
    const gridAt = markup.indexOf('id="ft-grid"');
    expect(headerAt).toBeGreaterThan(-1);
    expect(railAt).toBeGreaterThan(headerAt);
    expect(gridAt).toBeGreaterThan(railAt);
  });

  it("prerenders the total active-deal count, unfiltered (#281)", () => {
    const markup = home();
    const total = activeOffers(index).length;
    expect(total).toBeGreaterThan(0);
    expect(markup).toContain(
      `<span class="stat-deals"><strong>${total}</strong> live offers</span>`,
    );
  });

  it("uses a singular label for a single live offer (#281)", () => {
    const one: OffersIndex = { ...index, offers: [offer()] };
    const markup = renderToStaticMarkup(<HomePage index={one} />);
    expect(markup).toContain("<strong>1</strong> live offer</span>");
  });

  it("counts only active offers — expired entries never inflate it (#281)", () => {
    const mixed: OffersIndex = {
      ...index,
      offers: [offer(), offer({ slug: "gone", status: "expired" })],
    };
    const markup = renderToStaticMarkup(<HomePage index={mixed} />);
    expect(markup).toContain("<strong>1</strong> live offer</span>");
    // …and the expired one is counted as evidence the list is pruned.
    expect(markup).toContain("<strong>1</strong> expired ");
  });

  it("shows the build's exact last-updated time as machine-readable <time> (#280)", () => {
    const markup = home();
    const m = /^([\d-]+)T(\d{2}):(\d{2})/.exec(index.generated_at);
    const expected = `${humanDate(m![1])} ${m![2]}:${m![3]} UTC`;
    // HTML attribute names are ASCII case-insensitive; React 19 emits the
    // JSX spelling verbatim, so match either casing.
    expect(markup).toMatch(
      new RegExp(
        `<time date[Tt]ime="${index.generated_at}">${expected}</time>`,
      ),
    );
    // Labelled in words, never by colour alone (WCAG 1.4.1).
    expect(markup).toContain('<span class="stat-updated">site rebuilt at ');
  });

  it("drops the updated chip rather than printing an unparseable date (#280)", () => {
    for (const generated_at of ["", "not-a-date-at-all", "2026-09-07"]) {
      const markup = renderToStaticMarkup(
        <HomePage index={{ ...index, generated_at }} />,
      );
      expect(markup).toContain('class="site-stats"');
      expect(markup).not.toContain("stat-updated");
    }
  });

  // The freshness-window clause was removed from the proof line (#281); the
  // rail must never mention re-check windows.
  const railFor = (
    offers: OfferEntry[],
    generated_at = "2026-09-04T06:00:00Z",
  ) =>
    renderToStaticMarkup(
      <HomePage index={{ ...index, offers, generated_at }} />,
    );

  it("no longer renders a re-check window clause (#281)", () => {
    const markup = railFor([
      offer({ verified_date: "2026-09-04" }),
      offer({ slug: "older", verified_date: "2026-09-03" }),
    ]);
    expect(markup).not.toContain("stat-checked");
    expect(markup).not.toContain("re-checked within");
  });

  it("mounts the traffic strip in the header, exactly once, on every route", () => {
    configureAnalytics({ statsSite: "https://luongnv89.goatcounter.com" });
    const pages = [
      home(),
      renderToStaticMarkup(<ArchivePage index={index} />),
      renderToStaticMarkup(<PrivacyPage />),
      renderToStaticMarkup(<AboutPage index={index} />),
      renderToStaticMarkup(
        <OfferDetailPage
          index={{ ...index, offers: [offer()] }}
          slug="example-offer"
        />,
      ),
    ];
    for (const markup of pages) {
      // Exactly one: initTrafficStrip resolves these ids with
      // getElementById, so a second mount would never be populated.
      expect(markup.match(/id="ft-traffic"/g)?.length).toBe(1);
      expect(markup.match(/id="ft-traffic-total"/g)?.length).toBe(1);
      expect(markup).toContain('class="stat-strip"');
      expect(markup).not.toContain('class="foot-traffic"');
      // In the header, above the footer, on every route.
      const stripAt = markup.indexOf('id="ft-traffic"');
      expect(stripAt).toBeGreaterThan(markup.indexOf('class="site-header"'));
      expect(stripAt).toBeLessThan(markup.indexOf('id="site-footer"'));
    }
  });

  it("carries site total and this page, no today count, and no owner-only link", () => {
    configureAnalytics({ statsSite: "https://luongnv89.goatcounter.com" });
    const markup = home();
    expect(markup).toContain('class="ft-stat-label">visits<');
    // #847: the strip no longer shows a today count.
    expect(markup).not.toContain('class="ft-stat-label">today<');
    expect(markup).not.toContain("ft-traffic-today");
    expect(markup).toContain('class="ft-stat-label">this page<');
    expect(markup.match(/id="ft-traffic-page"/g)?.length).toBe(1);
    // The GoatCounter dashboard is readable only by the site owner, so the
    // strip must not link visitors at a login wall.
    expect(markup).not.toContain("full stats");
    expect(markup).not.toContain('goatcounter.com"');
  });

  it("drops the header this-page count where the hero already shows it", () => {
    configureAnalytics({ statsSite: "https://luongnv89.goatcounter.com" });
    const detail = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
      />,
    );
    // The offer hero carries its own view count. Printing it again in the
    // header would duplicate the number and re-fetch the same counter,
    // since initTrafficStrip only fetches a window that is mounted.
    expect(detail).toContain('id="ft-traffic-total"');
    expect(detail).not.toContain('id="ft-traffic-page"');
    expect(detail).not.toContain("this page");
  });

  it("renders no traffic markup in the rail when GoatCounter is unset (#279)", () => {
    const markup = home();
    expect(markup).toContain('class="site-stats"');
    expect(markup).not.toContain("ft-traffic");
  });

  it("keeps rail layout CSS off the shared sheet and off detail HTML", () => {
    const css = readFileSync(
      path.resolve(import.meta.dirname, "styles/python-parity.css"),
      "utf8",
    );
    expect(css).not.toMatch(/\.site-stats\s*\{/);
    const homeMarkup = home();
    expect(homeMarkup).toContain(".site-stats{display:flex");
    // The traffic strip left the rail, so its overrides left the rail CSS.
    expect(homeMarkup).not.toContain('.site-stats [data-traffic="off"]');
    expect(homeMarkup).not.toContain(".site-stats :is(.stat-strip");
    const detail = renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
      />,
    );
    expect(detail).not.toContain(".site-stats{");
    expect(detail).not.toContain('class="site-stats"');
  });

  it("keeps the total fixed while the toolbar counter follows the filter (#281)", async () => {
    render(<HomePage index={index} />);
    const total = activeOffers(index).length;
    const deals = () =>
      document.querySelector(".stat-deals strong")?.textContent ?? "";
    expect(deals()).toBe(String(total));
    const search = document.getElementById("ft-search") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "zzzznomatchzzzz" } });
    await waitFor(() => {
      expect(
        document.getElementById("ft-results-status")?.textContent,
      ).toContain(`of ${total} offers`);
    });
    // The rail is the catalog total; only the toolbar line narrows.
    expect(deals()).toBe(String(total));
  });
});

// T4 / #507: the trust vocabulary has to reach every surface — the two pages a
// reader lands on, and the machine-readable collection metadata — or the
// definitions only exist in the code.
describe("trust vocabulary on the rendered surfaces (#507)", () => {
  const detail = () =>
    renderToStaticMarkup(
      <OfferDetailPage
        index={{ ...index, offers: [offer()] }}
        slug="example-offer"
      />,
    );

  it("renders the hover-free legend on the home listing", () => {
    const markup = renderToStaticMarkup(<HomePage index={index} />);
    expect(markup).toContain('id="trust-legend-head"');
    expect(markup).toContain("How to read these labels");
    expect(markup).toContain(REVIEW_STATUS_LABELS["to-be-verified"]);
    expect(markup).toContain(VERIFICATION_LABELS.social_proof);
    // Expanded by default: the definitions are in the first paint, not behind
    // a click. The nested full-definition disclosure is the only closed one.
    const legend = markup.slice(
      markup.indexOf('class="policy trust-legend"'),
      markup.indexOf('id="site-footer"'),
    );
    expect(legend.match(/<details open(?:=""|)>/g)).toHaveLength(1);
    expect(legend).toContain(REVIEW_STATUS["to-be-verified"].short);
    // The reference sits after the list it explains, before the footer, and
    // never inside the list.
    expect(markup.indexOf('id="trust-legend-head"')).toBeGreaterThan(
      markup.indexOf('id="ft-grid"'),
    );
    expect(markup.indexOf('id="trust-legend-head"')).toBeLessThan(
      markup.indexOf('id="site-footer"'),
    );
    expect(markup.match(/<li style/g)?.length).toBe(
      Math.min(PAGE_SIZE, activeOffers(index).length),
    );
  });

  it("renders the same legend at the bottom of an offer detail page", () => {
    const markup = detail();
    expect(markup).toContain('id="trust-legend-head"');
    expect(markup).toContain("How to read these labels");
    expect(markup).toContain(LAST_CHECKED.label);
    expect(markup).toMatch(/enrollment deadline/i);
    // Same page-bottom reference: after the article, before the footer.
    expect(markup.indexOf('id="trust-legend-head"')).toBeGreaterThan(
      markup.indexOf("</article>"),
    );
    expect(markup.indexOf('id="trust-legend-head"')).toBeLessThan(
      markup.indexOf('id="site-footer"'),
    );
  });

  it("makes no blanket 'verified' claim in the deployed collection metadata", () => {
    const markup = renderToStaticMarkup(<HomePage index={index} />);
    const graph = allJsonLd(markup)
      .map((block) => block["@graph"])
      .find(Array.isArray) as { "@type"?: string; name: string; description: string }[];
    const collection = graph.find(
      (node) => node["@type"] === "CollectionPage",
    )!;
    expect(collection.name).not.toMatch(/verified/i);
    expect(collection.name).toContain("review status and evidence level");
    expect(collection.description).toContain("evidence level");
    expect(collection.description).not.toMatch(/verified/i);
  });

  it("leaves every underlying trust value untouched", () => {
    // The wording pass must not move a single date, status, evidence or
    // signup value: the badges still key off the data, not the copy.
    const row = offer({
      review_status: "to-be-verified",
      verification: "social_proof",
      signup: "required",
      verified_date: "2026-09-30",
    });
    const markup = renderToStaticMarkup(
      <HomePage index={{ ...index, offers: [row] }} />,
    );
    expect(markup).toContain('data-verification="social_proof"');
    expect(markup).toContain('data-signup="required"');
    expect(markup).toContain('data-verified="2026-09-30"');
    expect(markup).toContain("badge-review-status-to-be-verified");
  });
});
