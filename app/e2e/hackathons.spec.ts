import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import "./http-preview";

// Hackathons tab (#848). The e2e build uses the real hackathons/ data on the
// real build clock, so the assertions read the build's own offers.json and
// never assume a specific event is still open.
type Built = {
  slug: string;
  format: "online" | "in-person" | "hybrid";
  location: { region: string } | null;
};
const HACKATHONS: Built[] =
  JSON.parse(
    readFileSync(
      path.resolve(import.meta.dirname, "../src/data/offers.json"),
      "utf8",
    ),
  ).hackathons ?? [];

const rows = (page: import("@playwright/test").Page) =>
  page.locator("#ft-hackathons-grid > li");

async function assertNoHorizontalOverflow(
  page: import("@playwright/test").Page,
) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, "horizontal overflow").toBeLessThanOrEqual(0);
}

test("Hackathons is linked from the primary nav and lists events apart from offers", async ({
  page,
}) => {
  await page.goto("/index.html");
  const nav = page.getByRole("navigation", { name: "Primary" });
  await nav.getByRole("link", { name: "Hackathons" }).click();
  await expect(page).toHaveURL(/\/hackathons\.html$/);
  await expect(page.locator("h1")).toHaveText("Upcoming hackathons");
  await expect(nav.getByRole("link", { name: "Hackathons" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    page.getByRole("note", { name: "Hackathons are not free offers" }),
  ).toBeVisible();
  if (HACKATHONS.length === 0) {
    await expect(
      page.getByRole("heading", { name: "No open hackathons right now" }),
    ).toBeVisible();
    return;
  }
  await expect(rows(page)).toHaveCount(HACKATHONS.length);
  await expect(rows(page).first().locator(".hackathon-deadline")).toContainText(
    /^(closes|ends) (today|tomorrow|in \d+ days)/,
  );
  const link = rows(page).first().locator("h2 a");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
  const cta = rows(page).first().locator(".hackathon-cta a");
  await expect(cta).toHaveText(/Event page/);
  await expect(cta).toHaveAttribute("target", "_blank");
  await expect(cta).toHaveAttribute("rel", /noopener/);
  await expect(page.locator("[data-ft-offer-id]")).toHaveCount(0);
});

// Credits used to share the themes line's grid cell and paint over it. The
// build's real data may have no event with credits on a given day, so when
// none is open the first card gets the component's credits markup (the same
// fixture sentence the unit tests use) before anything is measured.
const CREDITS_FIXTURE =
  "Credits: Every registered team receives $100 in Example API credits";

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test.describe(`card layout at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("tags, credits and the other card blocks never overlap; rail facts never wrap", async ({
      page,
    }) => {
      test.skip(HACKATHONS.length === 0, "no open hackathons in this build");
      await page.goto("/hackathons.html");
      await expect(rows(page)).toHaveCount(HACKATHONS.length);
      const report = await page.evaluate((fixture) => {
        const grid = document.querySelector("#ft-hackathons-grid")!;
        if (!grid.querySelector(".hackathon-credits")) {
          const card = grid.querySelector("article")!;
          const p = document.createElement("p");
          p.className = "row-meta hackathon-credits";
          const span = document.createElement("span");
          span.textContent = fixture;
          p.append(span);
          card.insertBefore(p, card.querySelector(".hackathon-themes"));
        }
        const overlap = (a: DOMRect, b: DOMRect) =>
          a.left < b.right - 0.5 &&
          b.left < a.right - 0.5 &&
          a.top < b.bottom - 0.5 &&
          b.top < a.bottom - 0.5;
        // Distinct line boxes a text node lays out on.
        const lines = (el: Element) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return new Set(
            [...range.getClientRects()]
              .filter((r) => r.width > 0)
              .map((r) => Math.round(r.top)),
          ).size;
        };
        const cards = [...grid.querySelectorAll("article")];
        return {
          withCredits: cards.filter((c) => c.querySelector(".hackathon-credits")).length,
          creditsVsThemes: cards.flatMap((c) => {
            const credits = c.querySelector(".hackathon-credits");
            const themes = c.querySelector(".hackathon-themes");
            if (!credits || !themes) return [];
            const cr = credits.getBoundingClientRect();
            const th = themes.getBoundingClientRect();
            return [
              {
                card: c.id,
                overlap: overlap(cr, th),
                stacked: cr.bottom <= th.top + 0.5,
              },
            ];
          }),
          overlaps: cards.flatMap((c) => {
            const blocks = [...c.children].filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            });
            const hits: string[] = [];
            for (let i = 0; i < blocks.length; i++)
              for (let j = i + 1; j < blocks.length; j++)
                if (
                  overlap(
                    blocks[i].getBoundingClientRect(),
                    blocks[j].getBoundingClientRect(),
                  )
                )
                  hits.push(`${c.id}: ${blocks[i].className} / ${blocks[j].className}`);
            return hits;
          }),
          wrapped: cards.flatMap((c) =>
            [
              ...c.querySelectorAll(
                ".hackathon-deadline > strong, .hackathon-deadline > time, .hackathon-deadline-note, .r-vfd",
              ),
            ]
              .filter((el) => lines(el) > 1)
              .map((el) => `${c.id}: ${el.textContent}`),
          ),
        };
      }, CREDITS_FIXTURE);
      expect(report.withCredits).toBeGreaterThan(0);
      for (const pair of report.creditsVsThemes) {
        expect(pair.overlap, `${pair.card}: credits overlap themes`).toBe(false);
        expect(pair.stacked, `${pair.card}: credits stack above themes`).toBe(true);
      }
      expect(report.overlaps).toEqual([]);
      expect(report.wrapped).toEqual([]);
      await assertNoHorizontalOverflow(page);
    });
  });
}

test("format chips and region select filter after hydration and sync the URL", async ({
  page,
}) => {
  test.skip(HACKATHONS.length === 0, "no open hackathons in this build");
  await page.goto("/hackathons.html");
  const group = page.getByRole("group", { name: "Filter by format" });
  const online = HACKATHONS.filter((h) => h.format !== "in-person").length;
  const inPerson = HACKATHONS.filter((h) => h.format !== "online").length;

  await group.getByRole("button", { name: "Online" }).click();
  await expect(page).toHaveURL(/\?format=online$/);
  await expect(rows(page)).toHaveCount(online);

  await group.getByRole("button", { name: "In-person" }).click();
  await expect(page).toHaveURL(/\?format=in-person$/);
  if (inPerson === 0) {
    await expect(
      page.getByRole("heading", { name: "No hackathons match these filters" }),
    ).toBeVisible();
  } else {
    await expect(rows(page)).toHaveCount(inPerson);
    const region = HACKATHONS.find((h) => h.location)!.location!.region;
    await page.getByLabel("Region (in-person events)").selectOption(region);
    await expect(page).toHaveURL(new RegExp(`region=${region}$`));
    await expect(rows(page)).toHaveCount(
      HACKATHONS.filter((h) => h.location?.region === region).length,
    );
  }

  // A deep link restores the filter on load.
  await page.goto("/hackathons.html?format=online");
  await expect(rows(page)).toHaveCount(online);
  await group.getByRole("button", { name: "All" }).click();
  await expect(rows(page)).toHaveCount(HACKATHONS.length);
  await expect(page).toHaveURL(/\/hackathons\.html$/);
});

test.describe("mobile viewport", () => {
  test.use({ viewport: { width: 375, height: 740 }, hasTouch: true });

  test("cards and filters fit a phone screen", async ({ page }) => {
    await page.goto("/hackathons.html");
    await expect(page.locator("h1")).toHaveText("Upcoming hackathons");
    await assertNoHorizontalOverflow(page);
    if (HACKATHONS.length === 0) return;
    const first = rows(page).first();
    await expect(first.locator("h2 a")).toBeVisible();
    await expect(first.locator(".hackathon-deadline")).toBeVisible();
    await page
      .getByRole("group", { name: "Filter by format" })
      .getByRole("button", { name: "Online" })
      .tap();
    await expect(page).toHaveURL(/\?format=online$/);
    await assertNoHorizontalOverflow(page);
  });
});
