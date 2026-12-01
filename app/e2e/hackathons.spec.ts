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
  await expect(page.locator("[data-ft-offer-id]")).toHaveCount(0);
});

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
