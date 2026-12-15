// Ambassador programs (#918): the category badge, the filter chip, and the
// "application, selection and content work" notice on cards and detail pages.
import { afterEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import HomePage from "./HomePage";
import OfferDetailPage from "./OfferDetailPage";
import { OfferRow } from "./OfferRow";
import {
  AMBASSADOR_NOTE,
  AMBASSADOR_ROW_NOTE,
  CATEGORIES,
  CATEGORY_LABELS,
  isAmbassador,
  offerMatches,
  type Offer,
  type OffersIndex,
} from "../lib/offers";
import { emptyState, parseState, serializeState } from "../lib/urlState";

const AMBASSADOR: Offer = {
  slug: "example-ambassador-program",
  title: "Example Ambassador Program",
  provider: "Example AI",
  category: "ambassador",
  amount: "10,000 credits / month",
  expiry_date: null,
  source_url: "https://example.com/ambassadors",
  verified_date: "2026-12-15",
  verification: "social_proof",
  review_status: "under-review",
  signup: "required",
  status: "active",
};

const REGULAR: Offer = {
  ...AMBASSADOR,
  slug: "regular-offer",
  title: "Regular Offer",
  category: "coding",
  source_url: "https://example.com/offer",
};

function index(offers: Offer[]): OffersIndex {
  return {
    generated_at: "2026-12-15T12:00:00Z",
    count: offers.length,
    active_count: offers.length,
    expired_count: 0,
    offers,
  };
}

function row(offer: Offer) {
  return render(
    <ol>
      <OfferRow
        offer={offer}
        index={0}
        buildDay="2026-12-15"
        pressed={{ category: "", verification: "", signup: "" }}
        onToggleTag={() => {}}
      />
    </ol>,
  );
}

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("ambassador vocabulary (#918)", () => {
  it("registers the category with an Ambassador label", () => {
    expect(CATEGORIES).toContain("ambassador");
    expect(CATEGORY_LABELS.ambassador).toBe("Ambassador");
  });

  it("names application, selection and content work in both notices", () => {
    for (const note of [AMBASSADOR_ROW_NOTE, AMBASSADOR_NOTE]) {
      expect(note).toMatch(/appl/i);
      expect(note).toMatch(/select/i);
      expect(note).toMatch(/content/i);
    }
    expect(AMBASSADOR_NOTE).toMatch(/not a no-strings freebie/);
  });

  it("isAmbassador is true only for the ambassador category", () => {
    expect(isAmbassador(AMBASSADOR)).toBe(true);
    expect(isAmbassador(REGULAR)).toBe(false);
    expect(isAmbassador({ category: "startup_program" })).toBe(false);
  });

  it("filters on the ambassador category like any other", () => {
    const state = { ...emptyState(), category: "ambassador" };
    expect(offerMatches(AMBASSADOR, state)).toBe(true);
    expect(offerMatches(REGULAR, state)).toBe(false);
  });

  it("round-trips ?category=ambassador and drops a misspelling", () => {
    expect(parseState("?category=ambassador").category).toBe("ambassador");
    expect(serializeState({ ...emptyState(), category: "ambassador" })).toBe(
      "category=ambassador",
    );
    expect(parseState("?category=ambassadors").category).toBe("");
  });
});

describe("ambassador card (#918)", () => {
  it("shows the Ambassador tag and the requirements line", () => {
    const { container } = row(AMBASSADOR);
    const tag = container.querySelector(
      '[data-ft-tag="category"][data-ft-tag-value="ambassador"]',
    );
    expect(tag?.textContent).toBe("Ambassador");
    expect(tag?.querySelector("use")?.getAttribute("href")).toBe(
      "#ti-ambassador",
    );
    expect(container.querySelector(".r-ambassador")?.textContent).toBe(
      AMBASSADOR_ROW_NOTE,
    );
  });

  it("leaves the requirements line off every other card", () => {
    const { container } = row(REGULAR);
    expect(container.querySelector(".r-ambassador")).toBeNull();
    expect(container.textContent).not.toContain(AMBASSADOR_ROW_NOTE);
  });
});

describe("ambassador detail page (#918)", () => {
  it("states the application, selection and content requirement", () => {
    const html = renderToStaticMarkup(
      <OfferDetailPage index={index([AMBASSADOR])} slug={AMBASSADOR.slug} />,
    );
    expect(html).toContain('class="od-ambassador" role="note"');
    expect(html).toContain(AMBASSADOR_NOTE);
    expect(html).toContain("badge-category-ambassador");
  });

  it("keeps the notice when the program has ended", () => {
    const ended = { ...AMBASSADOR, status: "expired" as const };
    const html = renderToStaticMarkup(
      <OfferDetailPage index={index([ended])} slug={ended.slug} />,
    );
    expect(html).toContain(AMBASSADOR_NOTE);
  });

  it("shows no notice on a regular offer", () => {
    const html = renderToStaticMarkup(
      <OfferDetailPage index={index([REGULAR])} slug={REGULAR.slug} />,
    );
    expect(html).not.toContain("od-ambassador");
  });
});

describe("ambassador filter chip (#918)", () => {
  it("narrows the home list to ambassador programs and sets the URL", () => {
    render(<HomePage index={index([AMBASSADOR, REGULAR])} />);
    const chip = document.querySelector(
      '[data-ft-category="ambassador"]',
    ) as HTMLElement;
    expect(chip).not.toBeNull();
    expect(chip.textContent).toContain("Ambassador");
    expect(chip).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(chip);
    expect(new URLSearchParams(window.location.search).get("category")).toBe(
      "ambassador",
    );
    const listed = [...document.querySelectorAll("article.card")].map(
      (el) => el.id,
    );
    expect(listed).toEqual([`offer-${AMBASSADOR.slug}`]);
    expect(screen.getByText(AMBASSADOR_ROW_NOTE)).toBeInTheDocument();
  });
});
