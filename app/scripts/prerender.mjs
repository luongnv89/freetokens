#!/usr/bin/env node
// Prerender step (tasks.md Tasks 1.5 + 2.4, epic #114, issues #119/#123):
// bundles the page tree with esbuild (already in the tree via vite), renders
// EVERY static route the live site serves with react-dom/server, and injects
// each document's markup into a copy of the `vite build` shell so dist/
// carries one full HTML file per route — /, /archive, /privacy, and
// offers/<slug>.html per entry in src/data/offers.json — plus feed.xml and
// sitemap.xml.
//
// Route generation is data-driven: adding an offer YAML regenerates
// offers.json (prebuild load:data) and the next build emits its detail page
// with no source edit. Depth-1 documents get their asset hrefs rewritten
// from ./ to ../ so the relative base stays deploy-base safe under the
// GitHub Pages /<repo>/ subpath (#60).
//
// Chosen over vite-react-ssg and Vite built-in prerender for the POC because
// it adds no dependencies (ADR-002 supply-chain mitigation). See ADR-002.
//
// Usage: node scripts/prerender.mjs [--dist dist] [--entry src/prerender/entry.tsx]
//        [--data src/data/offers.json] [--base-url https://...]

import { build } from "esbuild";
import { readFile, writeFile, rm, mkdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildFeed, DEFAULT_BASE_URL } from "./feed.mjs";
import { buildSitemap } from "./sitemap.mjs";
import { envValue } from "./env-file.mjs";
import { allowFormAction, loadNewsletter } from "./newsletter.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let distDir = path.join(here, "..", "dist");
let entry = path.join(here, "..", "src", "prerender", "entry.tsx");
let dataFile = path.join(here, "..", "src", "data", "offers.json");
let baseUrl;
for (let i = 0; i < process.argv.length; i++) {
  if (process.argv[i] === "--dist") distDir = path.resolve(process.argv[++i]);
  else if (process.argv[i] === "--entry")
    entry = path.resolve(process.argv[++i]);
  else if (process.argv[i] === "--data")
    dataFile = path.resolve(process.argv[++i]);
  else if (process.argv[i] === "--base-url") baseUrl = process.argv[++i];
}

if (!existsSync(dataFile)) {
  console.error(
    `error: ${dataFile} not found; run \`npm run load:data\` first`,
  );
  process.exit(1);
}
const index = JSON.parse(await readFile(dataFile, "utf8"));

function resolveMeasurementId(raw) {
  const value = (raw ?? "").trim();
  if (!value) return "";
  return /^G-[A-Z0-9]{6,12}$/.test(value) ? value : "";
}
function resolveStatsSite(raw) {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (!value) return "";
  try {
    const parsed = new URL(value);
    const origin = `${parsed.protocol}//${parsed.host}`;
    if (
      parsed.protocol !== "https:" ||
      !parsed.host ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      (parsed.pathname !== "/" && parsed.pathname !== "") ||
      !/^https:\/\/[^\s"'<>]+$/.test(origin)
    ) {
      return "";
    }
    return origin;
  } catch {
    return "";
  }
}

export function resolveSearchConsoleToken(raw) {
  const value = (raw ?? "").trim();
  if (!value) return "";
  if (/["'<>\s]/.test(value)) return "";
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return "";
  return value;
}

const newsletter = loadNewsletter();

const outfile = path.join(distDir, ".prerender", "entry.cjs");
await mkdir(path.dirname(outfile), { recursive: true });
await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: "cjs",
  platform: "node",
  jsx: "automatic",
  loader: { ".css": "empty" },
  logLevel: "silent",
  // Same env names as vite.config.ts / deploy.yml. Empty when unset so
  // prerendered HTML never leaks tracker ids or loader markup.
  define: {
    __FT_GA_ID__: JSON.stringify(
      resolveMeasurementId(
        envValue("GA_MEASUREMENT_ID", path.join(here, "..")),
      ),
    ),
    __FT_NEWSLETTER__: JSON.stringify(newsletter),
    __FT_GC_SITE__: JSON.stringify(
      resolveStatsSite(envValue("GOATCOUNTER_SITE_URL", path.join(here, ".."))),
    ),
  },
  // Render from the SAME dataset that drives route emission (--data), not
  // whatever was frozen into the bundle at build time.
  plugins: [
    {
      name: "offers-data-override",
      setup(b) {
        b.onLoad({ filter: /(?:^|\/)src\/data\/offers\.json$/ }, async () => ({
          contents: await readFile(dataFile, "utf8"),
          loader: "json",
        }));
        // Aggregated details map (issue #128). Sibling of --data when present,
        // else the generated src/data/details.json. Empty object if neither
        // exists so a synthetic --data-only prerender still bundles.
        // Unverified leads (#660): sibling of --data when present, else the
        // generated src/data/unverified.json, else an empty list.
        b.onLoad({ filter: /(?:^|\/)src\/data\/unverified\.json$/ }, async () => {
          const sibling = path.join(path.dirname(dataFile), "unverified.json");
          const fallback = path.join(here, "..", "src", "data", "unverified.json");
          const file = existsSync(sibling) ? sibling : fallback;
          return {
            contents: existsSync(file)
              ? await readFile(file, "utf8")
              : '{"generated_at":"","count":0,"leads":[]}',
            loader: "json",
          };
        });
        // Guide pages data (#1016): same sibling-then-generated rule.
        b.onLoad({ filter: /(?:^|\/)src\/data\/guides\.json$/ }, async () => {
          const sibling = path.join(path.dirname(dataFile), "guides.json");
          const fallback = path.join(here, "..", "src", "data", "guides.json");
          const file = existsSync(sibling) ? sibling : fallback;
          return {
            contents: existsSync(file)
              ? await readFile(file, "utf8")
              : '{"generated_at":"","startup":{"total_usd":0,"counted":0,"programs":0,"layers":[]},"ended":{"rechecked":0,"pulled_30d":0,"offers":[]}}',
            loader: "json",
          };
        });
        b.onLoad({ filter: /(?:^|\/)src\/data\/details\.json$/ }, async () => {
          const sibling = path.join(path.dirname(dataFile), "details.json");
          const fallback = path.join(here, "..", "src", "data", "details.json");
          const file = existsSync(sibling) ? sibling : fallback;
          return {
            contents: existsSync(file) ? await readFile(file, "utf8") : "{}",
            loader: "json",
          };
        });
      },
    },
  ],
});

try {
  const {
    renderRoute,
    leadMetaDescription,
    dealMetaDescription,
    dealsPageDescription,
    hackathonsPageDescription,
    newsletterPageDescription,
    startupPageTitle,
    startupPageDescription,
    endedPageTitle,
    endedPageDescription,
  } = await import(
    pathToFileURL(outfile).href
  );
  const indexPath = path.join(distDir, "index.html");
  if (!existsSync(indexPath)) {
    console.error(`error: ${indexPath} not found; run \`vite build\` first`);
    process.exit(1);
  }
  // The signup form posts to its provider, which form-action must allow
  // (#1015). public/_headers carries the same policy as the meta tag.
  const template = allowFormAction(
    await readFile(indexPath, "utf8"),
    newsletter,
  );
  const headersPath = path.join(distDir, "_headers");
  if (newsletter && existsSync(headersPath)) {
    await writeFile(
      headersPath,
      allowFormAction(await readFile(headersPath, "utf8"), newsletter),
    );
  }
  const origin = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const searchConsoleToken = resolveSearchConsoleToken(
    process.env.SEARCH_CONSOLE_TOKEN,
  );

  // React SSR emits camelCase `dateTime`; normalize to the lowercase spelling
  // build.py ships for byte parity (HTML attribute names are case-insensitive,
  // but a rendered-HTML diff should not show phantom differences).
  const normalize = (html) =>
    html.replace(/<time dateTime=/g, "<time datetime=");

  // Matches both a fresh vite shell (<div id="root"></div>) and an already
  // prerendered document, so re-running the script over the same dist is
  // idempotent. The mount sits immediately before </body>; the injected
  // markup's own divs close inside it.
  const MOUNT_RE =
    /<div id="root"( data-page="[^"]*")?( data-slug="[^"]*")?( data-base-url="[^"]*")?>[\s\S]*<\/div>(?=\s*<\/body>)/;

  function htmlAttr(text) {
    return String(text)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  // build.py render_offer_html: summary truncated at 160 chars, else generic.
  function offerMetaDescription(offer, detail) {
    const summary = detail?.summary ?? "";
    if (summary) {
      return summary.length > 160
        ? summary.slice(0, 157).trimEnd() + "..."
        : summary;
    }
    return (
      `${offer.amount} from ${offer.provider} — free AI credits, ` +
      "tagged by review status, evidence level and sign-up need."
    );
  }

  const SOCIAL_META_START = "<!-- free-ai-credits:social-meta:start -->";
  const SOCIAL_META_END = "<!-- free-ai-credits:social-meta:end -->";
  const SOCIAL_META_RE =
    /[ \t]*<!-- free-ai-credits:social-meta:start -->[\s\S]*?[ \t]*<!-- free-ai-credits:social-meta:end -->/g;
  const DESCRIPTION_META_RE =
    /[ \t]*<meta\s+name="description"\s+content="[^"]*"\s*\/?>(?:[ \t]*(?:\r?\n))?/gi;
  const CANONICAL_LINK_RE =
    /[ \t]*<link\b(?=[^>]*\brel="[^"]*\bcanonical\b[^"]*")[^>]*>(?:[ \t]*(?:\r?\n))?/gi;
  const VERIFICATION_META_RE =
    /[ \t]*<meta\s+name="google-site-verification"[^>]*>(?:[ \t]*(?:\r?\n))?/gi;

  function renderSocialMetadata({ title, description, canonical, type }) {
    const image = `${origin}/og.png`;
    return [
      `    ${SOCIAL_META_START}`,
      `    <link rel="canonical" href="${htmlAttr(canonical)}" />`,
      `    <meta property="og:title" content="${htmlAttr(title)}" />`,
      `    <meta property="og:description" content="${htmlAttr(description)}" />`,
      `    <meta property="og:url" content="${htmlAttr(canonical)}" />`,
      `    <meta property="og:type" content="${type}" />`,
      `    <meta property="og:site_name" content="Free AI Credits" />`,
      `    <meta property="og:image" content="${htmlAttr(image)}" />`,
      `    <meta property="og:image:width" content="1200" />`,
      `    <meta property="og:image:height" content="630" />`,
      `    <meta property="og:image:type" content="image/png" />`,
      `    <meta name="twitter:card" content="summary_large_image" />`,
      `    <meta name="twitter:title" content="${htmlAttr(title)}" />`,
      `    <meta name="twitter:description" content="${htmlAttr(description)}" />`,
      `    <meta name="twitter:image" content="${htmlAttr(image)}" />`,
      `    ${SOCIAL_META_END}`,
    ].join("\n");
  }

  function fillPage({
    markup,
    title,
    description,
    canonical,
    depth = 0,
    page,
    slug,
    baseUrl,
    markdownHref,
  }) {
    // All dynamic replacements go through replacer FUNCTIONS: offer copy
    // routinely contains "$15K"-style amounts, and a string replacement
    // would treat "$1" as a regex backreference and corrupt the text.
    let doc = template;
    doc = doc.replace(
      /<title>.*?<\/title>/s,
      () => `<title>${htmlAttr(title)}</title>`,
    );
    // Vite pretty-prints the shell meta tag across lines; match either form
    // so archive/privacy/detail get their own description (#132).
    let descriptionCount = 0;
    doc = doc.replace(DESCRIPTION_META_RE, () => {
      descriptionCount += 1;
      return descriptionCount === 1
        ? `    <meta name="description" content="${htmlAttr(description)}" />\n`
        : "";
    });
    if (descriptionCount === 0) {
      console.error("error: expected one description meta tag, found none");
      process.exit(1);
    }
    doc = doc.replace(CANONICAL_LINK_RE, "");
    doc = doc.replace(VERIFICATION_META_RE, "");
    const socialBlocks = doc.match(SOCIAL_META_RE) ?? [];
    if (socialBlocks.length !== 1) {
      console.error(
        `error: expected one social metadata block, found ${socialBlocks.length}`,
      );
      process.exit(1);
    }
    doc = doc.replace(SOCIAL_META_RE, () =>
      renderSocialMetadata({
        title,
        description,
        canonical,
        type: page === "detail" ? "article" : "website",
      }),
    );
    if (searchConsoleToken) {
      const tag = `    <meta name="google-site-verification" content="${htmlAttr(searchConsoleToken)}" />`;
      doc = doc.replace(SOCIAL_META_END, `${SOCIAL_META_END}\n${tag}`);
    }
    // Depth-1 documents must climb out of offers/: every root-relative asset
    // reference emitted by Vite gets one ../ prefix.
    if (depth > 0)
      doc = doc.replaceAll(/((?:src|href)=")\.\//g, `$1${"../".repeat(depth)}`);
    // Per-page markdown twin (#524): GitHub Pages cannot negotiate
    // Accept: text/markdown, so discovery rides on a rel=alternate link to the
    // generated .md next to each route (scripts/generate-markdown.mjs).
    // Absolute href keeps offers/<slug>.html resolving to offers/<slug>.md
    // instead of climbing a directory like the ./ asset rewrite above.
    // Strip any previously injected twin link first: a re-run reads
    // dist/index.html (already stamped) as the template, so without this
    // every page would accumulate one more link per rerun — same
    // strip-then-write pattern as canonical/social above. The title
    // attribute is the marker; the static llms.txt/llms-full.txt alternates
    // in the shell carry different titles and are untouched.
    doc = doc.replace(
      /[ \t]*<link\b[^>]*title="Markdown version of this page"[^>]*\/?>[ \t]*(?:\r?\n)?/g,
      "",
    );
    if (markdownHref) {
      doc = doc.replace(
        "</title>",
        () =>
          `</title>\n    <link rel="alternate" type="text/markdown" title="Markdown version of this page" href="${htmlAttr(markdownHref)}" />`,
      );
    }
    const attrs =
      (page ? ` data-page="${page}"` : "") +
      (slug ? ` data-slug="${slug}"` : "") +
      // Production base URL for hydration parity: the client reads it back
      // so StructuredData renders byte-identical JSON-LD at any origin (#369).
      (baseUrl ? ` data-base-url="${htmlAttr(baseUrl)}"` : "");
    if (!MOUNT_RE.test(doc)) {
      console.error(
        `error: dist/index.html has no <div id="root"></div> mount point`,
      );
      process.exit(1);
    }
    return doc.replace(
      MOUNT_RE,
      () => `<div id="root"${attrs}>${normalize(markup)}</div>`,
    );
  }

  const written = [];

  // Home (/) — replaces vite's own index.html with the hydrated listing.
  await writeFile(
    indexPath,
    fillPage({
      markup: await renderRoute({ page: "home" }, origin),
      title: "Free AI Credits",
      description:
        "Every currently-claimable free AI credit offer, labeled with review status, evidence level, and sign-up need, on one fast page.",
      canonical: `${origin}/`,
      page: "home",
      baseUrl: origin,
      markdownHref: `${origin}/index.md`,
    }),
  );
  written.push("index.html");

  // Archive (/archive.html).
  await writeFile(
    path.join(distDir, "archive.html"),
    fillPage({
      markup: await renderRoute({ page: "archive" }, origin),
      title: "Offer Archive · Free AI Credits",
      description:
        "Reference archive of expired free AI credit offers, kept newest-first with their original terms.",
      canonical: `${origin}/archive.html`,
      page: "archive",
      baseUrl: origin,
      markdownHref: `${origin}/archive.md`,
    }),
  );
  written.push("archive.html");

  // Unverified leads (/unverified.html, #660). No Markdown twin: leads stay
  // out of every agent-facing text artifact (llms*.txt, *.md).
  await writeFile(
    path.join(distDir, "unverified.html"),
    fillPage({
      markup: await renderRoute({ page: "unverified" }, origin),
      title: "Unverified offers · Free AI Credits",
      description:
        "Free AI credit offers spotted on X or the web but not yet confirmed on the provider's official pages. Unconfirmed: they may be inaccurate or have ended.",
      canonical: `${origin}/unverified.html`,
      page: "unverified",
      baseUrl: origin,
    }),
  );
  written.push("unverified.html");

  // Deals page (/deals.html, #809): paid discounts, from offers.json's
  // `deals` section only.
  await writeFile(
    path.join(distDir, "deals.html"),
    fillPage({
      markup: await renderRoute({ page: "deals" }, origin),
      title: "AI deals (discounts, not free) · Free AI Credits",
      description: dealsPageDescription,
      canonical: `${origin}/deals.html`,
      page: "deals",
      baseUrl: origin,
    }),
  );
  written.push("deals.html");

  // Hackathons page (/hackathons.html, #848): upcoming events, from
  // offers.json's `hackathons` section only. No per-event pages: each card
  // links out to the event's own page.
  await writeFile(
    path.join(distDir, "hackathons.html"),
    fillPage({
      markup: await renderRoute({ page: "hackathons" }, origin),
      title: "Upcoming AI hackathons · Free AI Credits",
      description: hackathonsPageDescription,
      canonical: `${origin}/hackathons.html`,
      page: "hackathons",
      baseUrl: origin,
    }),
  );
  written.push("hackathons.html");

  // Guide pages (#1016): startup credit stack and ended-offers log.
  for (const [page, title, description] of [
    ["startup-credits", startupPageTitle, startupPageDescription],
    ["ended", endedPageTitle, endedPageDescription],
  ]) {
    await writeFile(
      path.join(distDir, `${page}.html`),
      fillPage({
        markup: await renderRoute({ page }, origin),
        title: `${title} · Free AI Credits`,
        description,
        canonical: `${origin}/${page}.html`,
        page,
        baseUrl: origin,
        markdownHref: `${origin}/${page}.md`,
      }),
    );
    written.push(`${page}.html`);
  }

  // Privacy policy (/privacy.html).
  await writeFile(
    path.join(distDir, "privacy.html"),
    fillPage({
      markup: await renderRoute({ page: "privacy" }, origin),
      title: "Privacy Policy · Free AI Credits",
      description:
        "How the Free AI Credits site handles data: consent-gated anonymized analytics, no accounts, no personal data stored on this site.",
      canonical: `${origin}/privacy.html`,
      page: "privacy",
      baseUrl: origin,
      markdownHref: `${origin}/privacy.md`,
    }),
  );
  written.push("privacy.html");

  // About (/about.html).
  await writeFile(
    path.join(distDir, "about.html"),
    fillPage({
      markup: await renderRoute({ page: "about" }, origin),
      title: "About · Free AI Credits",
      description:
        "What Free AI Credits is, how the listings are verified, and what the numbers mean.",
      canonical: `${origin}/about.html`,
      page: "about",
      baseUrl: origin,
      markdownHref: `${origin}/about.md`,
    }),
  );
  written.push("about.html");

  // Newsletter (/newsletter.html, #1015): only while a form is configured.
  const newsletterPath = path.join(distDir, "newsletter.html");
  await rm(newsletterPath, { force: true });
  if (newsletter) {
    await writeFile(
      newsletterPath,
      fillPage({
        markup: await renderRoute({ page: "newsletter" }, origin),
        title: "Newsletter · Free AI Credits",
        description: newsletterPageDescription,
        canonical: `${origin}/newsletter.html`,
        page: "newsletter",
        baseUrl: origin,
        markdownHref: `${origin}/newsletter.md`,
      }),
    );
    written.push("newsletter.html");
  }

  // One detail page per offer — active AND expired (#60), with summary /
  // claim steps / social proof when details.json has an entry (#128).
  // Unknown slugs can only come from stale links, which GitHub Pages
  // answers with its own 404; the graceful not-found state still ships
  // inside the app for hydration safety.
  const detailsSibling = path.join(path.dirname(dataFile), "details.json");
  const detailsFallback = path.join(here, "..", "src", "data", "details.json");
  const detailsPath = existsSync(detailsSibling)
    ? detailsSibling
    : detailsFallback;
  const details = existsSync(detailsPath)
    ? JSON.parse(await readFile(detailsPath, "utf8"))
    : {};
  const offersDir = path.join(distDir, "offers");
  await mkdir(offersDir, { recursive: true });
  const offerFileMtimes = new Map();
  for (const offer of index.offers) {
    const canonical = `${origin}/offers/${offer.slug}.html`;
    const offerPath = path.join(offersDir, `${offer.slug}.html`);
    await writeFile(
      offerPath,
      fillPage({
        markup: await renderRoute({ page: "detail", slug: offer.slug }, origin),
        title: `${offer.title} · Free AI Credits`,
        description: offerMetaDescription(offer, details[offer.slug]),
        canonical,
        depth: 1,
        page: "detail",
        slug: offer.slug,
        baseUrl: origin,
        markdownHref: `${origin}/offers/${offer.slug}.md`,
      }),
    );
    offerFileMtimes.set(offer.slug, (await stat(offerPath)).mtime);
  }
  written.push(`offers/*.html (${index.offers.length})`);

  // One page per unverified lead (#660) at unverified/<slug>.html — never in
  // offers/, never in the sitemap, feed or llms files, and no Markdown twin.
  // Same source as the bundled leads (sibling of --data, else the generated
  // src/data/unverified.json); a missing file means no lead pages.
  const leadsSibling = path.join(path.dirname(dataFile), "unverified.json");
  const leadsFallback = path.join(here, "..", "src", "data", "unverified.json");
  const leadsPath = existsSync(leadsSibling) ? leadsSibling : leadsFallback;
  const leads = existsSync(leadsPath)
    ? (JSON.parse(await readFile(leadsPath, "utf8")).leads ?? [])
    : [];
  const leadsDir = path.join(distDir, "unverified");
  // Rebuilt from scratch so a lead that went stale leaves no page behind.
  await rm(leadsDir, { recursive: true, force: true });
  if (leads.length > 0) await mkdir(leadsDir, { recursive: true });
  for (const lead of leads) {
    await writeFile(
      path.join(leadsDir, `${lead.slug}.html`),
      fillPage({
        markup: await renderRoute({ page: "lead", slug: lead.slug }, origin),
        title: `${lead.title} (unverified) · Free AI Credits`,
        description: leadMetaDescription(lead.claim),
        canonical: `${origin}/unverified/${lead.slug}.html`,
        depth: 1,
        page: "lead",
        slug: lead.slug,
        baseUrl: origin,
      }),
    );
  }
  written.push(`unverified/*.html (${leads.length})`);

  // Deal detail pages (deals/<slug>.html): one page per running deal (#809).
  // The folder is rebuilt from scratch so a deal that has ended since the
  // last build leaves no page behind.
  const deals = index.deals ?? [];
  const dealsDir = path.join(distDir, "deals");
  await rm(dealsDir, { recursive: true, force: true });
  if (deals.length > 0) await mkdir(dealsDir, { recursive: true });
  for (const deal of deals) {
    const dealPath = path.join(dealsDir, `${deal.slug}.html`);
    await writeFile(
      dealPath,
      fillPage({
        markup: await renderRoute({ page: "deal", slug: deal.slug }, origin),
        title: `${deal.title} (deal) · Free AI Credits`,
        description: dealMetaDescription(deal),
        canonical: `${origin}/deals/${deal.slug}.html`,
        depth: 1,
        page: "deal",
        slug: deal.slug,
        baseUrl: origin,
      }),
    );
  }
  written.push(`deals/*.html (${deals.length})`);

  // RSS at the previous URL, absolute links off DEFAULT_BASE_URL (#27).
  await writeFile(path.join(distDir, "feed.xml"), buildFeed(index, baseUrl));
  written.push("feed.xml");

  // Sitemap covers every prerendered route, including expired offers (#205).
  await writeFile(
    path.join(distDir, "sitemap.xml"),
    buildSitemap(index, baseUrl, {
      fileMtimes: offerFileMtimes,
      newsletter: Boolean(newsletter),
    }),
  );
  written.push("sitemap.xml");

  const kb = (n) => (n / 1024).toFixed(1);
  console.log(
    `prerendered ${written.length + index.offers.length + leads.length + deals.length - 3} routes -> ` +
      `${written.join(", ")} (${kb(Buffer.byteLength(template))} KB shell)`,
  );
} finally {
  await rm(path.join(distDir, ".prerender"), { recursive: true, force: true });
}
