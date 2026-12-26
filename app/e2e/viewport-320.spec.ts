import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import "./http-preview";

test.use({ viewport: { width: 320, height: 690 } });

const ROUTES = [
  "/index.html",
  "/archive.html",
  "/unverified.html",
  "/deals.html",
  "/hackathons.html",
  "/startup-credits.html",
  "/ended.html",
  "/privacy.html",
  "/offers/cursor-hobby-plan.html",
];

// One lead page (#660) when the build has a fresh lead.
const LEAD: { slug: string; title: string } | undefined = JSON.parse(
  readFileSync(
    path.resolve(import.meta.dirname, "../src/data/unverified.json"),
    "utf8",
  ),
).leads[0];
if (LEAD) ROUTES.push(`/unverified/${LEAD.slug}.html`);

async function assertNoHorizontalOverflow(
  page: import("@playwright/test").Page,
) {
  const overflow = await page.evaluate(() => {
    const html = document.documentElement;
    const body = document.body;
    return {
      html: html.scrollWidth - html.clientWidth,
      body: body.scrollWidth - body.clientWidth,
    };
  });
  expect(
    overflow.html,
    "documentElement horizontal overflow",
  ).toBeLessThanOrEqual(0);
  expect(overflow.body, "body horizontal overflow").toBeLessThanOrEqual(0);
}

for (const route of ROUTES) {
  test(`${route} has no horizontal overflow at 320px`, async ({ page }) => {
    await page.goto(route);
    if (route === "/index.html") {
      await expect(page.locator("ol#ft-grid")).toBeVisible();
    } else if (route === "/archive.html") {
      await expect(page.locator("h1")).toHaveText(
        /Expired offer archive|The archive is empty/,
      );
    } else if (route === "/unverified.html") {
      await expect(page.locator("h1")).toHaveText("Unverified offers");
    } else if (route === "/deals.html") {
      await expect(page.locator("h1")).toHaveText("AI deals");
    } else if (route === "/hackathons.html") {
      await expect(page.locator("h1")).toHaveText("Upcoming hackathons");
    } else if (route === "/startup-credits.html") {
      await expect(page.locator("h1")).toContainText(/how to stack/i);
    } else if (route === "/ended.html") {
      await expect(page.locator("h1")).toHaveText("Offers we pulled, and why");
    } else if (route.startsWith("/unverified/")) {
      await expect(page.locator("h1")).toHaveText(LEAD!.title);
    } else if (route === "/privacy.html") {
      await expect(page.locator("h1")).toHaveText("Privacy Policy");
    } else {
      await expect(page.locator("h1")).toContainText(/Cursor/i);
    }
    await assertNoHorizontalOverflow(page);
  });
}
