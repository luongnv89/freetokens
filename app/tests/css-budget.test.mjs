import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// CSS payload budget (issue #121): the rendered Tailwind build stays under a
// deliberate ceiling. The name is historical: the original ceiling was the
// byte size of the inline stylesheet the Python builder shipped, and that
// ceiling is RETIRED — the builder is decommissioned (#139) and the sheet it
// was compared against no longer resembles this one.
const APP_ROOT = path.resolve(import.meta.dirname, "..");

// What the current number covers instead is the warm-linen redesign: a
// two-scheme palette (light linen by default, warm charcoal under
// prefers-color-scheme: dark), the serif display face's @font-face blocks,
// the derived two-state tag colours that keep the thirteen locked hues
// legible on both grounds (theme-contrast.test.mjs), the card-plane listing
// rows with their category spines and hover lift, the rounded toolbar
// controls, the hot-today shelf, the offer-detail rail, and the motion
// system — staggered rise reveals, hover lifts, press scales — all of it
// duplicated for the reduced-motion gate. It also covers the hover-free trust
// legend (#507): a bordered note at the bottom of the page that names review
// status, evidence level and sign-up need with their meanings, borrowing the
// policy prose rules so the same words read the same on the listing, on an
// offer page and on the About page.
//
// The number is a BUDGET, not a checksum: measured raw CSS rounded up to the
// next 500 plus headroom, so a one-rule fix does not fail the build and another
// feature cannot land unnoticed. The warm-linen redesign measured 54,284 raw
// going in, which set the ceiling at 56,000. The trust legend then measured
// 56,040 raw with its mobile-height fix (the values flow inline instead of
// stacking a bullet each, which took the block from 756 px to ~250 px at 375
// CSS px), so the ceiling moves to 56,500 — the legend is worth the bytes, and
// its 460 bytes of headroom still fails on the next feature that lands
// unnoticed. Raise it deliberately, in this style, when a change is worth the
// bytes — giving bytes back does not spend them.
//
// 2026-10-06 (#548): the numbered pager under the offer list — the chip-pill
// page links and steps, the pressed-chip inversion on aria-current, the
// dimmed inert steps at the ends, the sub-30rem label collapse and tighter
// spacing, the coarse-pointer 44px targets, and the programmatic-focus and
// scroll-margin rules — measured 57,457 raw, so the ceiling moves to 58,000.
//
// 2026-11-17 (#748): community offers — the dashed "Community · not verified
// by freetokens" badge, the row's extra community grid area (wide and narrow
// layouts), the shared-by / giveaway / promo-code line with its copy control,
// and the detail page's dashed community panel — measured about 58,250 raw,
// so the ceiling moves to 58,500.
//
// 2026-11-27 (#809): deals — the "Deal · not free" badge, the not-free
// banner, the discount pill with its struck-through regular price, and the
// deals listing / related-card hue — measured 59,196 raw, so the ceiling
// moves to 59,500.
//
// 2026-12-01 (#848): hackathons — the "events, not free offers" note, the
// format chips + region select row (the select reuses the sort control's
// rules), the place / prize-total / quoted prize-line styles and the
// listing's no-animation rule — measured 59,906 raw, so the ceiling moves
// to 60,000.
//
// 2026-12-01 (#848 review): the hackathon card gets its own grid areas
// (credits and themes no longer share the meta cell), the "Event page" link,
// and a no-wrap deadline rail — measured 60,910 raw, so the ceiling moves to
// 61,000.
//
// 2026-12-15 (#918): ambassador programs — the category hue on the badge,
// filter chip, row spine and related card, the row's extra "apply, get
// selected, create content" grid area (wide and narrow layouts), and the
// detail page's requirements note — measured 61,826 raw, so the ceiling
// moves to 62,000.
const PYTHON_INLINE_CSS_BYTES = 62_000;

function cssBytesIn(dir) {
  let total = 0;
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) total += cssBytesIn(full);
    else if (entry.endsWith(".css")) total += statSync(full).size;
  }
  return total;
}

describe("rendered CSS payload budget (#121)", () => {
  it("vite build output stays within the Python builder's inline CSS", () => {
    const outDir = path.join(tmpdir(), `ft-budget-${process.pid}`);
    rmSync(outDir, { recursive: true, force: true });
    try {
      execFileSync(
        process.execPath,
        [
          "node_modules/vite/bin/vite.js",
          "build",
          "--outDir",
          outDir,
          "--emptyOutDir",
        ],
        {
          cwd: APP_ROOT,
          stdio: "pipe",
          // Vitest inherits NODE_ENV=test, which can skip minify and
          // wobble the byte count; pin production like bundle-budget.
          env: { ...process.env, NODE_ENV: "production" },
        },
      );
      const rendered = cssBytesIn(outDir);
      const baseline = PYTHON_INLINE_CSS_BYTES;
      expect(rendered).toBeGreaterThan(0);
      // Purge must be on: an unpurged utility sheet would blow the budget.
      expect(rendered).toBeLessThanOrEqual(baseline);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 240_000);
});
