import { afterEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import App from "../App";
import HackathonsPage from "./HackathonsPage";
import HomePage from "./HomePage";
import { resolveRoute } from "../routes";
import {
  deadlineBadge,
  filterHackathons,
  filtersFromSearch,
  placeOf,
  regionsIn,
  type Hackathon,
} from "../lib/hackathons";
import type { OffersIndex } from "../lib/offers";

// Hackathons (#848). Fixed fixture data and one injected build day: closed
// events are dropped by the build (load-hackathons.mjs), and the deadline
// badge counts from index.generated_at, never from the visitor's clock.
const TODAY = "2026-11-28";

function hackathon(overrides: Partial<Hackathon> = {}): Hackathon {
  return {
    kind: "hackathon",
    slug: "example-agents-online-hackathon",
    title: "Example Agents Online Hackathon",
    organizer: "Example AI",
    url: "https://example.com/hackathon",
    format: "online",
    location: null,
    start_date: "2026-11-20",
    end_date: "2026-12-12",
    registration_deadline: "2026-12-10",
    themes: ["AI agents", "LLMs"],
    prizes: {
      lines: [
        "First Place: $5,000 USD",
        "Second Place: $2,500 USD",
        "Third Place: $1,000 USD",
        "Honorable Mention: $500 USD",
      ],
      total: "$9,000 in prizes",
    },
    credits: "Every registered team receives $100 in Example API credits",
    eligibility: "Open to individuals aged 18 or older, worldwide.",
    existing_work_rule: "Projects must be newly created during the Submission Period.",
    source_url: "https://example.com/hackathon/rules",
    verified_at: "2026-11-27",
    ...overrides,
  };
}

const BERLIN = hackathon({
  slug: "example-devtools-berlin",
  title: "Example DevTools Berlin",
  organizer: "Example Org",
  url: "https://example.org/devtools-berlin",
  format: "in-person",
  location: { city: "Berlin", country: "Germany", region: "europe" },
  end_date: "2026-11-30",
  registration_deadline: "2026-11-28",
  prizes: { lines: ["1st place: €3,000"], total: "unknown" },
  credits: undefined,
});

const SF = hackathon({
  slug: "example-llm-hybrid-sf",
  title: "Example LLM Hybrid Jam",
  organizer: "Example Labs",
  format: "hybrid",
  location: {
    city: "San Francisco",
    country: "United States",
    region: "north-america",
  },
  end_date: "2026-11-29",
  registration_deadline: null,
  prizes: { lines: [], total: "unknown" },
  credits: "$250 in Example Cloud credits per participant",
});

// The build's order: nearest closing day first.
const ALL = [BERLIN, SF, hackathon()];

function indexWith(hackathons: Hackathon[]): OffersIndex {
  return {
    generated_at: `${TODAY}T06:00:00Z`,
    count: 0,
    active_count: 0,
    expired_count: 0,
    offers: [],
    hackathons,
  };
}

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("hackathon helpers (#848)", () => {
  it("words the deadline badge from the build day", () => {
    expect(deadlineBadge(BERLIN, TODAY)).toBe("closes today");
    expect(deadlineBadge(hackathon({ registration_deadline: "2026-11-29" }), TODAY)).toBe(
      "closes tomorrow",
    );
    expect(deadlineBadge(hackathon(), TODAY)).toBe("closes in 12 days");
    // No registration deadline on the page: the end date is used, and said.
    expect(deadlineBadge(SF, TODAY)).toBe("ends tomorrow");
  });

  it("filters by format (hybrid matches both) and region", () => {
    const slugs = (list: Hackathon[]) => list.map((h) => h.slug);
    expect(slugs(filterHackathons(ALL, "", ""))).toEqual(slugs(ALL));
    expect(slugs(filterHackathons(ALL, "online", ""))).toEqual([
      "example-llm-hybrid-sf",
      "example-agents-online-hackathon",
    ]);
    expect(slugs(filterHackathons(ALL, "in-person", ""))).toEqual([
      "example-devtools-berlin",
      "example-llm-hybrid-sf",
    ]);
    expect(slugs(filterHackathons(ALL, "", "europe"))).toEqual(["example-devtools-berlin"]);
    expect(filterHackathons(ALL, "online", "europe")).toEqual([]);
    expect(regionsIn(ALL)).toEqual(["europe", "north-america"]);
  });

  it("reads only known filter values from the URL", () => {
    expect(filtersFromSearch("?format=in-person&region=asia")).toEqual({
      format: "in-person",
      region: "asia",
    });
    expect(filtersFromSearch("?format=hybrid&region=mars")).toEqual({
      format: "",
      region: "",
    });
  });

  it("names the place of in-person events only", () => {
    expect(placeOf(BERLIN)).toBe("Berlin, Germany");
    expect(placeOf(hackathon())).toBeNull();
    expect(
      placeOf(
        hackathon({
          format: "in-person",
          location: { city: "unknown", country: "unknown", region: "asia" },
        }),
      ),
    ).toBe("Asia");
  });
});

describe("Hackathons page (#848)", () => {
  it("renders cards in build order with badge, prizes, credits and an external link", () => {
    render(<HackathonsPage index={indexWith(ALL)} />);
    const cards = screen.getAllByRole("article");
    expect(cards.map((c) => c.id)).toEqual([
      "hackathon-example-devtools-berlin",
      "hackathon-example-llm-hybrid-sf",
      "hackathon-example-agents-online-hackathon",
    ]);
    const [berlin, sf, online] = cards;
    expect(within(berlin).getByText("closes today")).toBeInTheDocument();
    expect(within(berlin).getByText("Berlin, Germany")).toBeInTheDocument();
    expect(within(berlin).getByText("In-person")).toBeInTheDocument();
    expect(within(berlin).getByText("Prizes: total not stated")).toBeInTheDocument();
    expect(within(sf).getByText("ends tomorrow")).toBeInTheDocument();
    expect(
      within(sf).getByText("Credits: $250 in Example Cloud credits per participant"),
    ).toBeInTheDocument();
    expect(within(online).getByText("closes in 12 days")).toBeInTheDocument();
    expect(within(online).getByText("Prizes: $9,000 in prizes")).toBeInTheDocument();
    // First three quoted lines, then a pointer to the rest.
    expect(within(online).getByText("First Place: $5,000 USD")).toBeInTheDocument();
    expect(within(online).queryByText("Honorable Mention: $500 USD")).toBeNull();
    expect(within(online).getByText("+1 more on the event page")).toBeInTheDocument();
    const link = within(online).getByRole("link", {
      name: /^Example Agents Online Hackathon/,
    });
    expect(link).toHaveAttribute("href", "https://example.com/hackathon");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    const cta = within(online).getByRole("link", { name: /Event page for/ });
    expect(cta).toHaveTextContent("Event page →");
    expect(cta).toHaveAttribute("href", "https://example.com/hackathon");
    expect(cta).toHaveAttribute("target", "_blank");
    expect(cta.getAttribute("rel")).toContain("noopener");
    // Credits and themes are separate blocks with their own grid areas.
    const credits = online.querySelector(".hackathon-credits");
    const themes = online.querySelector(".hackathon-themes");
    expect(credits).not.toBeNull();
    expect(themes).not.toBeNull();
    expect(credits).not.toBe(themes);
    expect(credits!.compareDocumentPosition(themes!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // "ends" (end-date fallback) always says the registration deadline is
    // unstated; "closes" never does.
    expect(within(sf).getByText("reg. deadline not stated")).toBeInTheDocument();
    expect(sf.querySelector(".hackathon-deadline")).toHaveAttribute(
      "title",
      expect.stringContaining("Registration deadline not stated"),
    );
    expect(within(online).queryByText("reg. deadline not stated")).toBeNull();
    // Screen readers get the full wording (the short note and the title
    // tooltip are not reliably announced).
    const fullNote =
      /Registration deadline not stated on the event page; counting to the event's end date/;
    const srNote = within(sf).getByText(fullNote);
    expect(srNote).toHaveClass("sr-only");
    expect(srNote.closest("[aria-hidden='true']")).toBeNull();
    expect(within(sf).getByText("reg. deadline not stated")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(online).queryByText(fullNote)).toBeNull();
    // The unstated-deadline note never glues onto the date
    // ("Nov 29, 2026reg. deadline not stated").
    expect(sf.querySelector(".row-rail")!.textContent).not.toMatch(/\d{4}[A-Za-z]/);
    for (const card of cards) {
      expect(card.querySelector("[data-ft-offer-id]")).toBeNull();
    }
    expect(
      screen.getByRole("note", { name: "Hackathons are not free offers" }),
    ).toBeInTheDocument();
  });

  it("filters by format chip and region select, mirrored in the URL", () => {
    render(<HackathonsPage index={indexWith(ALL)} />);
    const group = screen.getByRole("group", { name: "Filter by format" });
    fireEvent.click(within(group).getByRole("button", { name: "In-person" }));
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(window.location.search).toBe("?format=in-person");
    expect(within(group).getByRole("button", { name: "In-person" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const select = screen.getByLabelText("Region (in-person events)");
    expect(
      within(select).getAllByRole("option").map((o) => o.textContent),
    ).toEqual(["Any region", "Europe", "North America"]);
    fireEvent.change(select, { target: { value: "north-america" } });
    expect(screen.getAllByRole("article").map((c) => c.id)).toEqual([
      "hackathon-example-llm-hybrid-sf",
    ]);
    expect(window.location.search).toBe("?format=in-person&region=north-america");

    fireEvent.click(within(group).getByRole("button", { name: "Online" }));
    fireEvent.change(select, { target: { value: "europe" } });
    expect(screen.queryAllByRole("article")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Show all hackathons" }));
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(window.location.search).toBe("");
  });

  it("restores the filters from the URL after hydration", () => {
    window.history.replaceState(null, "", "/hackathons.html?format=online");
    render(<HackathonsPage index={indexWith(ALL)} />);
    expect(screen.getAllByRole("article").map((c) => c.id)).toEqual([
      "hackathon-example-llm-hybrid-sf",
      "hackathon-example-agents-online-hackathon",
    ]);
  });

  it("ignores a ?region= that no open event is in", () => {
    window.history.replaceState(null, "", "/hackathons.html?region=asia");
    render(<HackathonsPage index={indexWith(ALL)} />);
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getByLabelText("Region (in-person events)")).toHaveValue("");
  });

  it("prerenders every event regardless of the URL (filters apply after hydration)", () => {
    const html = renderToStaticMarkup(<HackathonsPage index={indexWith(ALL)} />);
    expect(html.match(/<article /g)).toHaveLength(3);
    expect(html).toContain("<h1>Upcoming hackathons</h1>");
    expect(html).toContain('aria-current="page"');
  });

  it("shows an empty state when no event is open", () => {
    render(<HackathonsPage index={indexWith([])} />);
    expect(screen.getByRole("heading", { name: "No open hackathons right now" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Filter by format" })).toBeNull();
  });

  it("hides the region select when no event has a location", () => {
    render(<HackathonsPage index={indexWith([hackathon()])} />);
    expect(screen.queryByLabelText("Region (in-person events)")).toBeNull();
  });

  it("is routed from data-page=hackathons and linked from the header", () => {
    document.body.innerHTML = '<div id="root" data-page="hackathons"></div>';
    expect(resolveRoute()).toEqual({ page: "hackathons" });
    document.body.innerHTML = "";
    const html = renderToStaticMarkup(
      <App index={indexWith(ALL)} route={{ page: "hackathons" }} />,
    );
    expect(html).toContain("Example DevTools Berlin");
    const home = renderToStaticMarkup(<HomePage index={indexWith(ALL)} />);
    expect(home).toContain('href="hackathons.html"');
    // Never a free offer: the home listing does not show an event.
    expect(home).not.toContain("Example DevTools Berlin");
  });
});
