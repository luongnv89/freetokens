import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import EndedPage from "./EndedPage";
import { SiteStats } from "./SiteStats";
import StartupCreditsPage from "./StartupCreditsPage";
import {
  EMPTY_GUIDES,
  roundedUsdLabel,
  startupTitle,
  usdLabel,
  type GuidesData,
} from "../lib/guides";

// Guide pages (#1016), rendered from a fixed build-time data set.
const row = {
  slug: "acme",
  title: "Acme for Startups",
  provider: "Acme",
  amount: "Up to $5,000 in credits",
  expiry_date: "2026-07-31",
  eligibility: "Under 5 years old.",
  ambassador: false,
  gated: false,
  paused: false,
  usd: 5000,
  open_usd: null,
};
const guides: GuidesData = {
  generated_at: "2026-06-30T06:00:00Z",
  startup: {
    total_usd: 1_205_000,
    counted: 2,
    programs: 3,
    layers: [
      {
        id: "cloud",
        offers: [
          row,
          { ...row, slug: "gated", title: "Gated", gated: true, eligibility: null, expiry_date: null },
          { ...row, slug: "split", title: "Split", gated: true, usd: 200_000, open_usd: 5000 },
        ],
      },
    ],
  },
  ended: {
    rechecked: 40,
    pulled_30d: 7,
    offers: [
      { slug: "gone", title: "Gone Offer", provider: "Acme", expiry_date: "2026-06-29", reason: "The page is gone." },
    ],
  },
};

describe("StartupCreditsPage", () => {
  it("titles the page with the computed total and lists each offer's facts", () => {
    const { container } = render(<StartupCreditsPage guides={guides} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "$1M+ in startup credits listed: how to stack them for an AI startup",
    );
    expect(container).toHaveTextContent(
      "$1,205,000 listed across 2 programs; no single startup can get all of it.",
    );
    const item = container.querySelector<HTMLElement>('[data-stack-offer="acme"]')!;
    expect(within(item).getByRole("link")).toHaveAttribute("href", "offers/acme.html");
    expect(item).toHaveTextContent("Up to $5,000 in credits");
    expect(item).toHaveTextContent("Who can apply: Under 5 years old.");
    expect(item).toHaveTextContent("Ends Jul 31, 2026");
    const gated = container.querySelector<HTMLElement>('[data-stack-offer="gated"]')!;
    expect(gated).toHaveTextContent("Who can apply: see the offer page");
    expect(gated).toHaveTextContent("Terms mention an investor, accelerator or partner.");
    expect(gated).not.toHaveTextContent("Ends");
    const split = container.querySelector<HTMLElement>('[data-stack-offer="split"]')!;
    expect(split).toHaveTextContent("Up to $5,000 self-funded, $200,000 via a provider.");
    expect(split).not.toHaveTextContent("Terms mention");
  });

  it("states no figure when there is none", () => {
    render(<StartupCreditsPage guides={EMPTY_GUIDES} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "How to stack free credits for an AI startup",
    );
    expect(screen.getByText("No live startup programs right now")).toBeInTheDocument();
  });
});

describe("headline total", () => {
  it.each([
    [0, null],
    [99_999, null],
    [100_000, "$100K+"],
    [199_999, "$100K+"],
    [999_999, "$900K+"],
    [1_000_000, "$1M+"],
    [1_999_999, "$1M+"],
    [3_000_000, "$3M+"],
    [3_999_999, "$3M+"],
    [12_345_678, "$12M+"],
  ])("rounds %d down to %s", (usd, label) => {
    expect(roundedUsdLabel(usd)).toBe(label);
    const title = startupTitle({
      ...guides,
      startup: { ...guides.startup, total_usd: usd },
    });
    expect(title).toBe(
      label
        ? `${label} in startup credits listed: how to stack them for an AI startup`
        : "How to stack free credits for an AI startup",
    );
  });
});

describe("EndedPage", () => {
  it("shows both header counts, and each offer's end date and reason", () => {
    const { container } = render(<EndedPage guides={guides} />);
    expect(container.querySelector(".count")).toHaveTextContent(
      "40 offers in the nightly re-check · 7 pulled in the last 30 days",
    );
    const item = container.querySelector('[data-ended-offer="gone"]')!;
    expect(item).toHaveTextContent("Ended Jun 29, 2026");
    expect(item).toHaveTextContent("Reason: The page is gone.");
  });
});

describe("links to the guide pages", () => {
  it("home's freshness line links the ended log", () => {
    render(<SiteStats activeCount={1} generatedAt="2026-06-30T06:00:00Z" />);
    expect(screen.getByRole("link", { name: /offers we pulled/i })).toHaveAttribute(
      "href",
      "ended.html",
    );
  });

  it("home's freshness line draws no separator node that could be left alone (#931)", () => {
    const { container } = render(
      <SiteStats activeCount={2} archivedCount={3} generatedAt="2026-06-30T06:00:00Z" />,
    );
    const items = container.querySelectorAll(
      ".site-stats > .od-status-items > .od-status-item",
    );
    expect(Array.from(items, (item) => item.textContent)).toEqual([
      "2 live offers",
      "3 expired moved to the archive",
      "site rebuilt at Jun 30, 2026 06:00 UTC",
      "offers we pulled, and why",
    ]);
    expect(container.querySelector(".site-stats")!.textContent).not.toContain("·");
  });

  it("nav and footer link the pages; usdLabel groups thousands", () => {
    render(<EndedPage guides={guides} />);
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: "Startup credits" })).toHaveAttribute(
      "href",
      "startup-credits.html",
    );
    const foot = screen.getByRole("navigation", { name: "Site" });
    expect(within(foot).getByRole("link", { name: "Ended offers" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect([usdLabel(50), usdLabel(1000), usdLabel(3213299)]).toEqual([
      "$50", "$1,000", "$3,213,299",
    ]);
  });
});
