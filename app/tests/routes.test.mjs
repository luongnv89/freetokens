import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  existsSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import { promisify } from "node:util";
import { SITEMAP_NAMESPACE } from "../scripts/sitemap.mjs";
import { loadDeals } from "../scripts/load-deals.mjs";
import { loadHackathons } from "../scripts/load-hackathons.mjs";

// The one deal fixture (#809): fictional, test-only, never published.
const DEAL_FIXTURES = path.resolve(import.meta.dirname, "..", "..", "tests", "fixtures", "deals");
// Fictional hackathon fixtures (#848), test-only, never published.
const HACKATHON_FIXTURES = path.resolve(import.meta.dirname, "..", "..", "tests", "fixtures", "hackathons");

// Routing + prerender contract (issue #123): the built output must contain
// one HTML file per live route — /, /archive, /privacy, offers/<slug>.html
// for every entry in the frozen data contract, plus feed.xml — at the same
// paths the Python builder serves today. Route generation is data-driven:
// adding an offer to offers.json (regenerated from YAML by load:data)
// produces its page on the next build with no source edit.
const APP_ROOT = path.resolve(import.meta.dirname, "..");
const ROBOTS_SITEMAP = "Sitemap: https://freetokens.custats.info/sitemap.xml";

// Child processes run asynchronously (#676): a synchronous build blocks the
// test worker's event loop, so vitest could neither enforce a timeout nor
// answer its own worker RPC (which gives up after 60 s on a loaded host).
const execFileAsync = promisify(execFile);

// Every scratch path this file writes under tmpdir() (#702). Each is
// registered by its exact path before anything creates it, so the afterAll
// below removes it even when a build or assertion fails midway; nothing is
// ever matched by pattern, so a concurrent run's folders are never touched.
const scratchPaths = new Set();

function scratch(name) {
  const p = path.join(tmpdir(), name);
  scratchPaths.add(p);
  return p;
}

afterAll(() => {
  for (const p of scratchPaths) rmSync(p, { recursive: true, force: true });
});

async function runNode(args) {
  // Kill the child once it has run for ROUTE_TEST_TIMEOUT. The timer starts
  // with the child, so a hung build can outlive a timed-out test, but only
  // for a bounded time, never indefinitely.
  await execFileAsync(process.execPath, args, {
    cwd: APP_ROOT,
    // Signup off, whatever config/newsletter.yaml says (#1015): these tests
    // pin the page set; newsletter.test.mjs covers the signup build.
    env: { ...process.env, NEWSLETTER_CONFIG: "off" },
    timeout: ROUTE_TEST_TIMEOUT,
    killSignal: "SIGKILL",
  });
}

async function prerender(distDir, dataFile, baseUrl) {
  const args = ["scripts/prerender.mjs", "--dist", distDir];
  if (dataFile) args.push("--data", dataFile);
  if (baseUrl) args.push("--base-url", baseUrl);
  await runNode(args);
}

async function viteBuild(outDir) {
  await runNode([
    "node_modules/vite/bin/vite.js",
    "build",
    "--outDir",
    outDir,
    "--emptyOutDir",
  ]);
}

function headOf(html) {
  const end = html.indexOf("</head>");
  if (end < 0) throw new Error("document has no </head>");
  return html.slice(0, end);
}

function htmlAttr(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// React escapes text nodes like attributes, plus the apostrophe.
function htmlText(value) {
  return htmlAttr(value).replaceAll("'", "&#x27;");
}

function metaContents(html, attribute, name) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [
    ...headOf(html).matchAll(
      new RegExp(
        `<meta\\s+${attribute}="${escapedName}"\\s+content="([^"]*)"\\s*/?>`,
        "g",
      ),
    ),
  ].map((match) => match[1]);
}

function canonicalValues(html) {
  return [
    ...headOf(html).matchAll(
      /<link\s+rel="canonical"\s+href="([^"]+)"\s*\/?>(?:\s*)/g,
    ),
  ].map((match) => match[1]);
}

const OG_PROPERTIES = [
  "og:title",
  "og:description",
  "og:url",
  "og:type",
  "og:site_name",
  "og:image",
];
const TWITTER_PROPERTIES = [
  "twitter:card",
  "twitter:title",
  "twitter:description",
  "twitter:image",
];

function headShape(html) {
  const head = headOf(html);
  const count = (pattern) => head.match(pattern)?.length ?? 0;
  return {
    lang: [...html.matchAll(/<html\s+lang="([^"]+)"/g)].map(
      (match) => match[1],
    ),
    charset: count(/<meta\s+charset="[^"]+"\s*\/?\s*>/g),
    viewport: metaContents(html, "name", "viewport").length,
    description: metaContents(html, "name", "description").length,
    canonical: canonicalValues(html).length,
    og: OG_PROPERTIES.map(
      (property) => metaContents(html, "property", property).length,
    ),
    twitter: TWITTER_PROPERTIES.map(
      (name) => metaContents(html, "name", name).length,
    ),
  };
}

function headings(html) {
  return html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/g) ?? [];
}

function breadcrumbData(html) {
  const marker = '<script type="application/ld+json">';
  let cursor = 0;
  while (true) {
    const start = html.indexOf(marker, cursor);
    if (start < 0) break;
    const end = html.indexOf("</script>", start);
    if (end < 0) break;
    const parsed = JSON.parse(html.slice(start + marker.length, end));
    if (parsed["@type"] === "BreadcrumbList") return parsed;
    cursor = end + "</script>".length;
  }
  throw new Error("document has no breadcrumb JSON-LD");
}

function graphData(html) {
  const marker = '<script type="application/ld+json">';
  let cursor = 0;
  while (true) {
    const start = html.indexOf(marker, cursor);
    if (start < 0) break;
    const end = html.indexOf("</script>", start);
    if (end < 0) break;
    const parsed = JSON.parse(html.slice(start + marker.length, end));
    if (Array.isArray(parsed["@graph"])) return parsed["@graph"];
    cursor = end + "</script>".length;
  }
  throw new Error("document has no @graph JSON-LD");
}

// Takes the already-parsed page: jsdom parsing dominates the breadcrumb walk
// over every offer page, so each page is parsed once, not twice (#676).
function breadcrumbNames(document) {
  const nav = document.querySelector('nav[aria-label="Breadcrumb"]');
  if (!nav) throw new Error("document has no breadcrumb nav");
  return [...nav.querySelectorAll('a, [aria-current="page"]')].map(
    (element) => element.textContent?.trim() ?? "",
  );
}

// Most tests here spawn a real `vite build` and/or `prerender.mjs`, or walk
// every prerendered page; measured on a 2-vCPU host that takes ~4-50 s per
// test depending on load, and it grows with the catalogue. The default 5 s
// (and the old 10/15/60 s overrides) failed them on slow runs (#676).
const ROUTE_TEST_TIMEOUT = 120_000;

describe("static route coverage (#123)", { timeout: ROUTE_TEST_TIMEOUT }, () => {
  const outDir = scratch(`ft-routes-${process.pid}`);
  let index;

  beforeAll(async () => {
    await viteBuild(outDir);
    await prerender(outDir);
    index = JSON.parse(
      readFileSync(path.join(APP_ROOT, "src/data/offers.json"), "utf8"),
    );
  }, 240_000);

  it("emits one HTML file per live route at the previous URLs", () => {
    expect(existsSync(path.join(outDir, "index.html"))).toBe(true);
    expect(existsSync(path.join(outDir, "archive.html"))).toBe(true);
    expect(existsSync(path.join(outDir, "privacy.html"))).toBe(true);
    expect(existsSync(path.join(outDir, "about.html"))).toBe(true);
    expect(existsSync(path.join(outDir, "feed.xml"))).toBe(true);

    const emitted = readdirSync(path.join(outDir, "offers")).sort();
    const expected = index.offers.map((o) => `${o.slug}.html`).sort();
    expect(emitted).toEqual(expected);
  });

  it("copies the robots policy and keeps it stable across builds", async () => {
    const readRobots = () =>
      readFileSync(path.join(outDir, "robots.txt"), "utf8");
    const first = readRobots();
    expect(first).toContain("User-agent: *\nAllow: /\n");
    expect(
      first.split("\n").filter((line) => line === ROBOTS_SITEMAP),
    ).toHaveLength(1);
    expect(first).not.toContain("\0");

    for (const bot of [
      "GPTBot",
      "ClaudeBot",
      "Google-Extended",
      "CCBot",
      "Bytespider",
    ]) {
      expect(first).toContain(`User-agent: ${bot}\nDisallow: /\n`);
    }
    for (const bot of [
      "Googlebot",
      "Bingbot",
      "DuckDuckBot",
      "OAI-SearchBot",
      "PerplexityBot",
      "ChatGPT-User",
      "Claude-User",
    ]) {
      expect(first).toContain(`User-agent: ${bot}\nAllow: /\n`);
    }

    await viteBuild(outDir);
    await prerender(outDir);
    expect(readRobots()).toBe(first);
  });

  it("emits an absolute sitemap for fixed and offer routes", () => {
    const sitemap = readFileSync(path.join(outDir, "sitemap.xml"), "utf8");
    const document = new DOMParser().parseFromString(
      sitemap,
      "application/xml",
    );
    expect(document.querySelector("parsererror")).toBeNull();
    expect(document.documentElement.localName).toBe("urlset");
    expect(document.documentElement.namespaceURI).toBe(SITEMAP_NAMESPACE);

    const urls = [...document.getElementsByTagNameNS(SITEMAP_NAMESPACE, "url")];
    expect(urls).toHaveLength(index.offers.length + (index.deals ?? []).length + 11);
    expect(
      urls.map(
        (url) =>
          url.getElementsByTagNameNS(SITEMAP_NAMESPACE, "loc")[0].textContent,
      ),
    ).toEqual([
      "https://freetokens.custats.info/",
      "https://freetokens.custats.info/archive.html",
      "https://freetokens.custats.info/unverified.html",
      "https://freetokens.custats.info/deals.html",
      "https://freetokens.custats.info/hackathons.html",
      "https://freetokens.custats.info/startup-credits.html",
      "https://freetokens.custats.info/ended.html",
      "https://freetokens.custats.info/privacy.html",
      "https://freetokens.custats.info/about.html",
      "https://freetokens.custats.info/brand-showcase.html",
      "https://freetokens.custats.info/feed.xml",
      ...index.offers.map(
        (offer) => `https://freetokens.custats.info/offers/${offer.slug}.html`,
      ),
      ...(index.deals ?? []).map(
        (deal) => `https://freetokens.custats.info/deals/${deal.slug}.html`,
      ),
    ]);

    const today = new Date().toISOString().slice(0, 10);
    for (const url of urls) {
      const lastmod = url.getElementsByTagNameNS(
        SITEMAP_NAMESPACE,
        "lastmod",
      )[0].textContent;
      expect(lastmod).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(lastmod <= today).toBe(true);
    }
  });

  it("prerenders the Unverified page from its own artifact only (#660)", () => {
    const html = readFileSync(path.join(outDir, "unverified.html"), "utf8");
    expect(html).toContain('data-page="unverified"');
    expect(html).toContain("<h1>Unverified offers</h1>");
    expect(html).toContain("not confirmed on an official page");
    expect(headOf(html)).toContain(
      '<link rel="canonical" href="https://freetokens.custats.info/unverified.html"',
    );
    const { leads } = JSON.parse(
      readFileSync(path.join(APP_ROOT, "src/data/unverified.json"), "utf8"),
    );
    if (leads.length === 0) {
      // Empty or missing unverified/: empty state, banner still shown.
      expect(html).toContain("Nothing unconfirmed right now");
      expect(html).toContain("Leads appear here for 3 days after someone posts them");
    }
    for (const lead of leads) {
      expect(html).toContain(htmlText(lead.title));
      expect(index.offers.some((o) => o.slug === lead.slug)).toBe(false);
      expect(existsSync(path.join(outDir, "offers", `${lead.slug}.html`))).toBe(false);
    }
    // Every page links the new tab beside Archive.
    for (const file of ["index.html", "archive.html", "about.html"]) {
      expect(readFileSync(path.join(outDir, file), "utf8")).toContain(
        'href="unverified.html"',
      );
    }
  });

  it("renders fixture leads newest post first with nofollow ugc sources, only on /unverified.html", async () => {
    const dataDir = scratch(`ft-routes-leads-data-${process.pid}`);
    const leadsDist = scratch(`ft-routes-leads-${process.pid}`);
    rmSync(dataDir, { recursive: true, force: true });
    mkdirSync(dataDir, { recursive: true });
    for (const name of ["offers.json", "details.json"]) {
      copyFileSync(path.join(APP_ROOT, "src/data", name), path.join(dataDir, name));
    }
    const source = (n, date) => ({
      url: `https://x.com/fixture/status/${n}`,
      type: "x",
      author: "Fixture",
      handle: "@fixture",
      date,
    });
    const fixtureLead = (slug, title, posted) => ({
      slug,
      provider: "Fixture AI",
      title,
      claim: `Fixture claim for ${title}.`,
      amount_claimed: "$5 in credits",
      sources: [source(slug.length, posted)],
      posted,
      first_seen: posted,
      last_seen: posted,
      reason: "bot_walled",
      reason_detail: "The pricing page returned HTTP 403.",
      official_urls_tried: ["https://fixture.example/pricing"],
    });
    writeFileSync(
      path.join(dataDir, "unverified.json"),
      JSON.stringify({
        generated_at: "2026-11-03T00:00:00Z",
        count: 2,
        leads: [
          fixtureLead("fixture-newer", "Fixture newer lead", "2026-11-03"),
          fixtureLead("fixture-older-one", "Fixture older lead", "2026-11-01"),
        ],
      }),
    );
    rmSync(leadsDist, { recursive: true, force: true });
    cpSync(outDir, leadsDist, { recursive: true });
    // A page left by a lead that has since gone stale must not survive (#683).
    mkdirSync(path.join(leadsDist, "unverified"), { recursive: true });
    writeFileSync(path.join(leadsDist, "unverified", "fixture-stale.html"), "stale");
    await prerender(leadsDist, path.join(dataDir, "offers.json"));
    // The llms and Markdown generators run after prerender in postbuild.
    const generated = ["--data", path.join(dataDir, "offers.json"),
      "--details", path.join(dataDir, "details.json"), "--dist", leadsDist];
    await runNode(["scripts/generate-llms.mjs", ...generated,
      "--public-dir", path.join(dataDir, "public")]);
    await runNode(["scripts/generate-markdown.mjs", ...generated]);
    const html = readFileSync(path.join(leadsDist, "unverified.html"), "utf8");
    expect(html.indexOf("Fixture newer lead")).toBeGreaterThan(0);
    expect(html.indexOf("Fixture newer lead")).toBeLessThan(html.indexOf("Fixture older lead"));
    // Listing: offer-style rows linking to each lead's own page.
    expect(html).toContain('posted<!-- --> <time datetime="2026-11-03">Nov 3, 2026</time>');
    expect(html).toContain('href="unverified/fixture-newer.html"');
    expect(html).not.toContain("https://x.com/fixture");
    // Each lead gets its own page under unverified/, with the sources.
    expect(readdirSync(path.join(leadsDist, "unverified")).sort()).toEqual([
      "fixture-newer.html",
      "fixture-older-one.html",
    ]);
    const leadHtml = readFileSync(
      path.join(leadsDist, "unverified", "fixture-newer.html"),
      "utf8",
    );
    expect(leadHtml).toContain('data-page="lead"');
    expect(leadHtml).toContain('data-slug="fixture-newer"');
    expect(leadHtml).toContain("<h1>Fixture newer lead</h1>");
    expect(leadHtml).toContain("First spotted");
    expect(headOf(leadHtml)).toContain(
      '<link rel="canonical" href="https://freetokens.custats.info/unverified/fixture-newer.html"',
    );
    expect(headOf(leadHtml)).not.toContain("Markdown version of this page");
    const tags = [...leadHtml.matchAll(/<a href="(https:\/\/x\.com\/fixture[^"]*)" rel="([^"]*)"/g)];
    expect(tags).toHaveLength(1);
    for (const [, , rel] of tags) expect(rel).toBe("nofollow ugc noopener noreferrer");
    expect(leadHtml).not.toContain("data-ft-offer-id");
    expect(leadHtml).toContain("Official pages we checked");
    expect(leadHtml).toContain('href="https://fixture.example/pricing"');
    // JSON-LD: a plain WebPage whose description is the meta description.
    const graph = graphData(leadHtml);
    expect(graph.some((n) => n["@type"] === "Offer")).toBe(false);
    const webPage = graph.find((n) => n["@type"] === "WebPage");
    expect(webPage.url).toBe("https://freetokens.custats.info/unverified/fixture-newer.html");
    expect(metaContents(leadHtml, "name", "description")).toEqual([
      htmlAttr(webPage.description),
    ]);
    expect(webPage.description).toBe("Unconfirmed: Fixture claim for Fixture newer lead.");
    for (const file of ["sitemap.xml", "feed.xml", "llms.txt", "llms-full.txt"]) {
      const text = readFileSync(path.join(leadsDist, file), "utf8");
      expect(text, file).not.toContain("/unverified/");
      expect(text, file).not.toContain("fixture-newer");
    }
    expect(existsSync(path.join(leadsDist, "unverified", "fixture-newer.md"))).toBe(false);
    for (const file of ["index.html", "archive.html", "about.html", "privacy.html"]) {
      expect(readFileSync(path.join(leadsDist, file), "utf8")).not.toContain("Fixture newer lead");
    }
    expect(readdirSync(path.join(leadsDist, "offers")).some((f) => f.startsWith("fixture-"))).toBe(false);
    rmSync(leadsDist, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }, 120_000);

  it("prerenders the Deals page and one page per running deal, apart from the free offers (#809)", async () => {
    const dataDir = scratch(`ft-routes-deals-data-${process.pid}`);
    const dealsDist = scratch(`ft-routes-deals-${process.pid}`);
    rmSync(dataDir, { recursive: true, force: true });
    mkdirSync(dataDir, { recursive: true });
    copyFileSync(path.join(APP_ROOT, "src/data", "details.json"), path.join(dataDir, "details.json"));
    // Build clock injected: the fixture runs 2026-11-20..2026-12-02.
    const deals = await loadDeals(DEAL_FIXTURES, "2026-11-28");
    expect(deals.map((d) => d.slug)).toEqual(["example-ai-pro-black-friday"]);
    const withDeals = { ...index, deals };
    writeFileSync(path.join(dataDir, "offers.json"), JSON.stringify(withDeals));
    rmSync(dealsDist, { recursive: true, force: true });
    cpSync(outDir, dealsDist, { recursive: true });
    // A page left by a deal that has since ended must not survive.
    mkdirSync(path.join(dealsDist, "deals"), { recursive: true });
    writeFileSync(path.join(dealsDist, "deals", "ended-deal.html"), "stale");
    await prerender(dealsDist, path.join(dataDir, "offers.json"));

    const html = readFileSync(path.join(dealsDist, "deals.html"), "utf8");
    expect(html).toContain('data-page="deals"');
    expect(html).toContain("<h1>AI deals</h1>");
    expect(html).toContain("Deal · not free");
    expect(html).toContain('class="deal-discount"');
    expect(html).toContain("50% off the first year");
    expect(html).toContain('ends<!-- --> <time datetime="2026-12-02">Dec 2, 2026</time>');
    expect(html).toContain('aria-label="Filter by occasion"');
    expect(html).toContain('href="deals/example-ai-pro-black-friday.html"');
    expect(html).not.toContain("data-ft-offer-id");
    expect(headOf(html)).toContain(
      '<link rel="canonical" href="https://freetokens.custats.info/deals.html"',
    );
    expect(readdirSync(path.join(dealsDist, "deals"))).toEqual(["example-ai-pro-black-friday.html"]);
    const dealHtml = readFileSync(
      path.join(dealsDist, "deals", "example-ai-pro-black-friday.html"),
      "utf8",
    );
    expect(dealHtml).toContain('data-page="deal"');
    expect(dealHtml).toContain('data-slug="example-ai-pro-black-friday"');
    expect(dealHtml).toContain("Example AI Pro — Black Friday</h1>");
    expect(dealHtml).toContain('class="od-cta" href="https://example.com/pricing"');
    expect(dealHtml).toContain("Get the deal at <!-- -->example.com");
    expect(dealHtml).toContain("EXAMPLE50");
    expect(dealHtml).toContain("the Black Friday window end (2 Dec) is used");
    expect(dealHtml).not.toContain("data-ft-offer-id");
    const graph = graphData(dealHtml);
    expect(graph.some((n) => n["@type"] === "Offer")).toBe(false);
    expect(metaContents(dealHtml, "name", "description")).toEqual([
      htmlAttr("Deal (not free): 50% off the first year on Example AI — ends 2026-12-02."),
    ]);
    expect(breadcrumbNames(new DOMParser().parseFromString(dealHtml, "text/html"))).toEqual([
      "Offers",
      "Deals",
      "Example AI Pro — Black Friday",
    ]);
    // Sitemap lists the deal page; the free surfaces never mention it.
    const sitemap = readFileSync(path.join(dealsDist, "sitemap.xml"), "utf8");
    expect(sitemap).toContain("/deals/example-ai-pro-black-friday.html");
    expect(readFileSync(path.join(dealsDist, "feed.xml"), "utf8")).not.toContain("Example AI");
    const home = readFileSync(path.join(dealsDist, "index.html"), "utf8");
    expect(home).not.toContain("Example AI Pro");
    expect(home).toContain('href="deals.html"');
    expect(readdirSync(path.join(dealsDist, "offers")).some((f) => f.startsWith("example-ai"))).toBe(false);
    rmSync(dealsDist, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }, 120_000);

  it("prerenders the Hackathons page from the hackathons section only (#848)", async () => {
    const dataDir = scratch(`ft-routes-hackathons-data-${process.pid}`);
    const hackDist = scratch(`ft-routes-hackathons-${process.pid}`);
    rmSync(dataDir, { recursive: true, force: true });
    mkdirSync(dataDir, { recursive: true });
    copyFileSync(path.join(APP_ROOT, "src/data", "details.json"), path.join(dataDir, "details.json"));
    // Build clock injected: three fixtures are open on 2026-11-28.
    const hackathons = await loadHackathons(HACKATHON_FIXTURES, "2026-11-28");
    const withHackathons = { ...index, generated_at: "2026-11-28T06:00:00Z", hackathons };
    writeFileSync(path.join(dataDir, "offers.json"), JSON.stringify(withHackathons));
    rmSync(hackDist, { recursive: true, force: true });
    cpSync(outDir, hackDist, { recursive: true });
    await prerender(hackDist, path.join(dataDir, "offers.json"));

    const html = readFileSync(path.join(hackDist, "hackathons.html"), "utf8");
    expect(html).toContain('data-page="hackathons"');
    expect(html).toContain("<h1>Upcoming hackathons</h1>");
    expect(html.match(/<article /g)).toHaveLength(3);
    expect(html).toContain("closes today");
    expect(html).toContain('href="https://example.org/devtools-berlin" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('aria-label="Filter by format"');
    expect(html).not.toContain("data-ft-offer-id");
    expect(headOf(html)).toContain(
      '<link rel="canonical" href="https://freetokens.custats.info/hackathons.html"',
    );
    const graph = graphData(html);
    expect(graph.some((n) => n["@type"] === "Offer")).toBe(false);
    expect(breadcrumbNames(new DOMParser().parseFromString(html, "text/html"))).toEqual([
      "Offers",
      "Hackathons",
    ]);
    // The free surfaces never mention an event.
    expect(readFileSync(path.join(hackDist, "feed.xml"), "utf8")).not.toContain("Example DevTools");
    const home = readFileSync(path.join(hackDist, "index.html"), "utf8");
    expect(home).not.toContain("Example DevTools");
    expect(home).toContain('href="hackathons.html"');
    rmSync(hackDist, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }, 120_000);

  it("renders the Deals empty state when no deal is running (#809)", () => {
    const html = readFileSync(path.join(outDir, "deals.html"), "utf8");
    expect(html).toContain('data-page="deals"');
    expect(html).toContain("Not free.");
    if ((index.deals ?? []).length === 0) {
      expect(html).toContain("No running deals right now");
      expect(existsSync(path.join(outDir, "deals"))).toBe(false);
    }
  });

  it("stamps each document so hydration lands on the right page", () => {
    expect(readFileSync(path.join(outDir, "index.html"), "utf8")).toContain(
      'data-page="home"',
    );
    expect(readFileSync(path.join(outDir, "archive.html"), "utf8")).toContain(
      'data-page="archive"',
    );
    expect(readFileSync(path.join(outDir, "privacy.html"), "utf8")).toContain(
      'data-page="privacy"',
    );
    expect(readFileSync(path.join(outDir, "about.html"), "utf8")).toContain(
      'data-page="about"',
    );

    const slug = index.offers[0].slug;
    const detail = readFileSync(
      path.join(outDir, "offers", `${slug}.html`),
      "utf8",
    );
    expect(detail).toContain(`data-page="detail"`);
    expect(detail).toContain(`data-slug="${slug}"`);
  });

  // Hydration parity (#369): the prerenderer stamps the production base URL
  // on #root so StructuredData renders byte-identical JSON-LD on the client
  // instead of recomputing it from window.location (React error #418).
  it("stamps the production base URL on every mount point for hydration parity", async () => {
    const { DEFAULT_BASE_URL } = await import("../src/lib/site.ts");
    const attr = `data-base-url="${DEFAULT_BASE_URL}"`;
    for (const file of [
      "index.html",
      "archive.html",
      "privacy.html",
      "about.html",
    ]) {
      expect(readFileSync(path.join(outDir, file), "utf8")).toContain(attr);
    }
    const detail = readFileSync(
      path.join(outDir, "offers", `${index.offers[0].slug}.html`),
      "utf8",
    );
    expect(detail).toContain(attr);
  });

  it("deep-links render full server-side content with JS disabled", () => {
    const offer = index.offers[0];
    const detail = readFileSync(
      path.join(outDir, "offers", `${offer.slug}.html`),
      "utf8",
    );
    expect(detail).toContain(`<h1>${htmlText(offer.title)}</h1>`);
    expect(detail).toContain(htmlText(offer.amount));
    // The claim CTA is real prerendered markup, not something JS injects.
    expect(detail).toMatch(new RegExp(`href="${offer.source_url}"`));
    expect(detail).toContain('class="claim-list"');
    expect(detail).toContain('type="checkbox"');
    expect(detail).toContain('class="share-copy"');
    expect(detail).not.toContain("offer_share");
    expect(detail).not.toContain("linkedin.com/sharing");
    expect(detail).not.toContain("data-ft-share");
  });

  it("emits crawlable breadcrumbs aligned with JSON-LD on every non-home route", async () => {
    const rootPages = [
      {
        file: "archive.html",
        names: ["Offers", "Archive"],
        urls: [
          "https://freetokens.custats.info/",
          "https://freetokens.custats.info/archive.html",
        ],
      },
      {
        file: "privacy.html",
        names: ["Offers", "Privacy"],
        urls: [
          "https://freetokens.custats.info/",
          "https://freetokens.custats.info/privacy.html",
        ],
      },
      {
        file: "startup-credits.html",
        names: ["Offers", "Startup credits"],
        urls: [
          "https://freetokens.custats.info/",
          "https://freetokens.custats.info/startup-credits.html",
        ],
      },
      {
        file: "ended.html",
        names: ["Offers", "Ended offers"],
        urls: [
          "https://freetokens.custats.info/",
          "https://freetokens.custats.info/ended.html",
        ],
      },
      {
        file: "about.html",
        names: ["Offers", "About"],
        urls: [
          "https://freetokens.custats.info/",
          "https://freetokens.custats.info/about.html",
        ],
      },
    ];

    for (const page of rootPages) {
      const html = readFileSync(path.join(outDir, page.file), "utf8");
      const document = new DOMParser().parseFromString(html, "text/html");
      const nav = document.querySelector('nav[aria-label="Breadcrumb"]');
      expect(nav).not.toBeNull();
      expect(nav?.querySelector('a[href="./index.html"]')).not.toBeNull();
      expect(nav?.querySelector('a[aria-current="page"]')).toBeNull();
      expect(nav?.querySelector('[aria-current="page"]')).not.toBeNull();
      expect(breadcrumbNames(document)).toEqual(page.names);

      const data = breadcrumbData(html);
      expect(data["@type"]).toBe("BreadcrumbList");
      expect(data.itemListElement.map((item) => item.name)).toEqual(page.names);
      expect(data.itemListElement.map((item) => item.position)).toEqual([1, 2]);
      expect(data.itemListElement.map((item) => item.item)).toEqual(page.urls);
    }

    for (const offer of index.offers) {
      // Parsing every page with jsdom takes tens of seconds; yield between
      // pages so the worker stays responsive (#676).
      await yieldToEventLoop();
      const html = readFileSync(
        path.join(outDir, "offers", `${offer.slug}.html`),
        "utf8",
      );
      const document = new DOMParser().parseFromString(html, "text/html");
      const nav = document.querySelector('nav[aria-label="Breadcrumb"]');
      expect(nav).not.toBeNull();
      expect(nav?.querySelector('a[href="../index.html"]')).not.toBeNull();
      expect(nav?.querySelector('a[aria-current="page"]')).toBeNull();
      expect(breadcrumbNames(document)).toEqual(["Offers", offer.title]);

      const data = breadcrumbData(html);
      expect(data["@type"]).toBe("BreadcrumbList");
      expect(data.itemListElement.map((item) => item.name)).toEqual([
        "Offers",
        offer.title,
      ]);
      expect(data.itemListElement.map((item) => item.position)).toEqual([1, 2]);
      expect(data.itemListElement.map((item) => item.item)).toEqual([
        "https://freetokens.custats.info/",
        `https://freetokens.custats.info/offers/${offer.slug}.html`,
      ]);
    }

    const home = readFileSync(path.join(outDir, "index.html"), "utf8");
    const homeDocument = new DOMParser().parseFromString(home, "text/html");
    // Home renders empty breadcrumbs (JSON-LD present, no self-link items)
    const homeNav = homeDocument.querySelector('nav[aria-label="Breadcrumb"]');
    expect(homeNav).not.toBeNull();
    expect(homeNav?.querySelectorAll("li").length).toBe(0);
    expect(home).toContain("BreadcrumbList");
  });

  it("uses the configured prerender base URL in breadcrumb JSON-LD", async () => {
    const customDir = scratch(`ft-routes-base-${process.pid}`);
    await viteBuild(customDir);
    await prerender(customDir, undefined, "https://example.test/subpath/");

    const archive = readFileSync(path.join(customDir, "archive.html"), "utf8");
    expect(
      breadcrumbData(archive).itemListElement.map((item) => item.item),
    ).toEqual([
      "https://example.test/subpath/",
      "https://example.test/subpath/archive.html",
    ]);

    const offer = index.offers[0];
    const detail = readFileSync(
      path.join(customDir, "offers", `${offer.slug}.html`),
      "utf8",
    );
    expect(
      breadcrumbData(detail).itemListElement.map((item) => item.item),
    ).toEqual([
      "https://example.test/subpath/",
      `https://example.test/subpath/offers/${offer.slug}.html`,
    ]);
  }, 240_000);

  it("emits exactly one primary h1 on every prerendered page", () => {
    const home = readFileSync(path.join(outDir, "index.html"), "utf8");
    expect(headings(home)).toHaveLength(1);
    // Home's h1 is the wordmark inside the brand bar. The slogan that used
    // to carry it is gone, and every other route has its own page heading,
    // so promoting the wordmark on home alone keeps exactly one h1 per page.
    expect(home).toContain('<h1 class="site-wordmark">Free AI Credits</h1>');
    expect(home).toMatch(
      /<div class="site-header">[\s\S]*<h1 class="site-wordmark">Free AI Credits/,
    );
    expect(home).not.toContain("site-slogan");
    expect(home).not.toContain("site-sub");

    for (const file of ["archive.html", "privacy.html", "about.html"]) {
      expect(
        headings(readFileSync(path.join(outDir, file), "utf8")),
      ).toHaveLength(1);
    }
    for (const offer of index.offers) {
      const detail = readFileSync(
        path.join(outDir, "offers", `${offer.slug}.html`),
        "utf8",
      );
      expect(headings(detail)).toHaveLength(1);
    }
  });

  it("keeps depth-1 asset references climbing back to site root", () => {
    const slug = index.offers[0].slug;
    const detail = readFileSync(
      path.join(outDir, "offers", `${slug}.html`),
      "utf8",
    );
    for (const m of detail.matchAll(/(?:src|href)="(\.[^"]*)"/g)) {
      expect(m[1].startsWith("../")).toBe(true);
    }
    // ...while root pages stay at ./
    const archive = readFileSync(path.join(outDir, "archive.html"), "utf8");
    expect(archive).toContain('href="./favicon.svg"');
  });

  it("discovers archive CSS before the module graph so FCP is not queued behind JS", () => {
    const archive = readFileSync(path.join(outDir, "archive.html"), "utf8");
    const cssAt = archive.search(/<link[^>]*rel="stylesheet"/i);
    const jsAt = archive.search(/<script[^>]*type="module"/i);
    expect(cssAt).toBeGreaterThan(-1);
    expect(jsAt).toBeGreaterThan(-1);
    expect(cssAt).toBeLessThan(jsAt);
  });

  it("ships RSS with absolute links off DEFAULT_BASE_URL", async () => {
    const { DEFAULT_BASE_URL } = await import("../src/lib/site.ts");
    const feed = readFileSync(path.join(outDir, "feed.xml"), "utf8");
    const active = index.offers.filter((o) => o.status !== "expired");
    expect(feed.match(/<item>/g)?.length).toBe(active.length);
    expect(feed).toContain(`<link>${DEFAULT_BASE_URL}/</link>`);
    for (const m of feed.matchAll(/<link>([^<]+)<\/link>/g)) {
      if (m[1] !== `${DEFAULT_BASE_URL}/`) {
        expect(m[1].startsWith(`${DEFAULT_BASE_URL}/offers/`)).toBe(true);
      }
    }
  });

  it("produces a new offer's page with no code edit (data-driven routes)", async () => {
    const dataCopy = scratch(`ft-data-${process.pid}.json`);
    writeFileSync(
      dataCopy,
      JSON.stringify({
        ...index,
        count: index.count + 1,
        active_count: index.active_count + 1,
        offers: [
          {
            slug: "zz-synthetic-new-offer",
            title: "Synthetic New Offer",
            provider: "Example",
            category: "coding",
            amount: "$0",
            expiry_date: null,
            source_url: "https://example.com",
            verified_date: "2026-08-01",
            verification: "unverified",
            review_status: "unverified",
            signup: "none",
            status: "active",
          },
          ...index.offers,
        ],
      }),
    );
    await prerender(outDir, dataCopy);
    const page = path.join(outDir, "offers", "zz-synthetic-new-offer.html");
    expect(existsSync(page)).toBe(true);
    expect(readFileSync(page, "utf8")).toContain(
      "<h1>Synthetic New Offer</h1>",
    );
    expect(readFileSync(page, "utf8")).toContain(
      "Open the official offer page.",
    );
    expect(readFileSync(page, "utf8")).not.toContain('class="od-brief"');
    // An offer with no summary falls back to the shared meta description
    // (#507): prerender.mjs keeps its own copy of that string for Node, and
    // this pins it to the one src/lib/offerDetails.ts renders.
    const { offerMetaDescription } = await import("../src/lib/offerDetails.ts");
    expect(
      metaContents(readFileSync(page, "utf8"), "name", "description"),
    ).toEqual([
      htmlAttr(
        offerMetaDescription({ amount: "$0", provider: "Example" }, undefined),
      ),
    ]);
    const feed = readFileSync(path.join(outDir, "feed.xml"), "utf8");
    expect(feed).toContain("<title>Synthetic New Offer</title>");
    expect(feed).toContain("/offers/zz-synthetic-new-offer.html");
  });

  // T4 / #507: the trust definitions have to survive prerender (the deployed
  // HTML a reader gets before any JS), and the collection metadata must stop
  // calling the mixed directory "verified".
  it("prerenders the hover-free trust legend on home and detail", () => {
    const home = readFileSync(path.join(outDir, "index.html"), "utf8");
    expect(home).toContain('id="trust-legend-head"');
    expect(home).toContain("How to read these labels");
    expect(home).toContain("review_status");
    expect(home).toContain("enrollment deadline");
    const slug = index.offers[0].slug;
    const detail = readFileSync(
      path.join(outDir, "offers", `${slug}.html`),
      "utf8",
    );
    expect(detail).toContain('id="trust-legend-head"');
    expect(detail).toContain("How to read these labels");
  });

  it("makes no blanket verified claim in the deployed collection metadata", () => {
    const home = readFileSync(path.join(outDir, "index.html"), "utf8");
    expect(home).not.toContain("verified free AI credit offers");
    const marker = '<script type="application/ld+json">';
    let collection;
    let cursor = 0;
    while (cursor < home.length) {
      const start = home.indexOf(marker, cursor);
      if (start < 0) break;
      const end = home.indexOf("</script>", start);
      const block = JSON.parse(home.slice(start + marker.length, end));
      if (Array.isArray(block["@graph"])) {
        collection = block["@graph"].find(
          (node) => node["@type"] === "CollectionPage",
        );
      }
      if (collection) break;
      cursor = end + "</script>".length;
    }
    expect(collection).toBeTruthy();
    expect(collection.name).toContain("review status and evidence level");
    expect(collection.name).not.toMatch(/verified/i);
    // The meta description and the structured data carry ONE description, so
    // the vocabulary cannot diverge between prerender and the React graph.
    expect(metaContents(home, "name", "description")).toEqual([
      htmlAttr(collection.description),
    ]);
  });

  it("stamps /privacy.html with its own title and meta description", () => {
    const privacy = readFileSync(path.join(outDir, "privacy.html"), "utf8");
    expect(privacy).toContain(
      "<title>Privacy Policy · Free AI Credits</title>",
    );
    expect(privacy).toContain(
      'content="How the Free AI Credits site handles data: consent-gated anonymized analytics, no accounts, no personal data stored on this site."',
    );
    expect(privacy).toContain("<main>");
  });

  it("puts a title and meta description on every route type", () => {
    const pages = [
      ["index.html", "Free AI Credits"],
      ["archive.html", "Offer Archive · Free AI Credits"],
      ["privacy.html", "Privacy Policy · Free AI Credits"],
      ["about.html", "About · Free AI Credits"],
    ];
    for (const [file, title] of pages) {
      const html = readFileSync(path.join(outDir, file), "utf8");
      expect(html).toContain(`<title>${title}</title>`);
      expect(html).toMatch(/<meta name="description" content="[^"]+"/);
    }
    const slug = index.offers[0].slug;
    const detail = readFileSync(
      path.join(outDir, "offers", `${slug}.html`),
      "utf8",
    );
    expect(detail).toContain(
      `<title>${index.offers[0].title} · Free AI Credits</title>`,
    );
    expect(detail).toMatch(/<meta name="description" content="[^"]+"/);
  });

  it("declares favicon and logo variants at #106 sizes", () => {
    const home = readFileSync(path.join(outDir, "index.html"), "utf8");
    expect(home).toContain('href="./favicon.svg"');
    expect(home).toContain('sizes="16x16"');
    expect(home).toContain('href="./logo-mark.svg"');
    expect(home).toContain('sizes="64x64"');
    expect(home).toContain('href="./logo-icon.svg"');
    expect(home).toContain('sizes="512x512"');
    expect(existsSync(path.join(outDir, "favicon.svg"))).toBe(true);
    expect(existsSync(path.join(outDir, "logo-mark.svg"))).toBe(true);
    expect(existsSync(path.join(outDir, "logo-icon.svg"))).toBe(true);
    expect(existsSync(path.join(outDir, "logo-full.svg"))).toBe(true);
    expect(existsSync(path.join(outDir, "logo-wordmark.svg"))).toBe(true);
    expect(existsSync(path.join(outDir, "og.png"))).toBe(true);
  });

  it("ships RSS autodiscovery in <head> and keeps the footer RSS link", async () => {
    const { DEFAULT_BASE_URL } = await import("../src/lib/site.ts");
    const home = readFileSync(path.join(outDir, "index.html"), "utf8");
    const head = home.slice(0, home.indexOf("</head>"));
    expect(head).toMatch(
      /<link[^>]*rel="alternate"[^>]*type="application\/rss\+xml"[^>]*href="(?:\.\/)?feed\.xml"/,
    );
    expect(home).toMatch(/<a href="(?:\.\/)?feed\.xml">RSS<\/a>/);

    const archive = readFileSync(path.join(outDir, "archive.html"), "utf8");
    expect(archive.slice(0, archive.indexOf("</head>"))).toMatch(
      /<link[^>]*rel="alternate"[^>]*type="application\/rss\+xml"[^>]*href="(?:\.\/)?feed\.xml"/,
    );

    const slug = index.offers[0].slug;
    const detail = readFileSync(
      path.join(outDir, "offers", `${slug}.html`),
      "utf8",
    );
    expect(detail.slice(0, detail.indexOf("</head>"))).toMatch(
      /<link[^>]*rel="alternate"[^>]*type="application\/rss\+xml"[^>]*href="\.\.\/feed\.xml"/,
    );
    // Internal page hrefs stay relative; only the feed uses the absolute origin.
    // Canonical metadata is absolute; internal anchor hrefs remain relative.
    expect(home).not.toMatch(
      /<a[^>]+href="https:\/\/luongnv89\.github\.io\/freetokens\//,
    );
  });

  // #524/#526: GitHub Pages cannot negotiate Accept: text/markdown nor emit
  // Link: headers, so discovery ships in-band — a rel=alternate link to the
  // page's generated .md twin plus the RFC 8288 relations from the template.
  it("advertises each route's markdown twin via rel=alternate text/markdown", async () => {
    const { DEFAULT_BASE_URL } = await import("../src/lib/site.ts");
    const mdAlternate = (html) =>
      [
        ...headOf(html).matchAll(
          /<link[^>]*rel="alternate"[^>]*type="text\/markdown"[^>]*href="([^"]+)"[^>]*>/g,
        ),
      ].map((m) => m[1]);

    const pages = [
      ["index.html", `${DEFAULT_BASE_URL}/index.md`],
      ["archive.html", `${DEFAULT_BASE_URL}/archive.md`],
      ["privacy.html", `${DEFAULT_BASE_URL}/privacy.md`],
      ["about.html", `${DEFAULT_BASE_URL}/about.md`],
      ["startup-credits.html", `${DEFAULT_BASE_URL}/startup-credits.md`],
      ["ended.html", `${DEFAULT_BASE_URL}/ended.md`],
    ];
    for (const [file, twin] of pages) {
      expect(
        mdAlternate(readFileSync(path.join(outDir, file), "utf8")),
        `${file} links its own .md twin`,
      ).toContain(twin);
    }
    for (const offer of index.offers.slice(0, 5)) {
      const detail = readFileSync(
        path.join(outDir, "offers", `${offer.slug}.html`),
        "utf8",
      );
      expect(mdAlternate(detail)).toContain(
        `${DEFAULT_BASE_URL}/offers/${offer.slug}.md`,
      );
      // The absolute twin href must not break the depth-1 ./ → ../ contract.
      expect(detail).not.toContain('href="./llms.txt"');
    }
  });

  it("carries RFC 8288 discovery relations in every prerendered head (#526)", () => {
    for (const file of ["index.html", "about.html", "privacy.html"]) {
      const head = headOf(readFileSync(path.join(outDir, file), "utf8"));
      expect(head).toMatch(
        /<link[^>]*rel="describedby"[^>]*type="text\/markdown"/,
      );
      expect(head).toMatch(
        /<link[^>]*rel="service-desc"[^>]*type="text\/markdown"/,
      );
      expect(head).toMatch(/<link[^>]*rel="service-doc"[^>]*href="/);
    }
    const detail = readFileSync(
      path.join(outDir, "offers", `${index.offers[0].slug}.html`),
      "utf8",
    );
    const detailHead = headOf(detail);
    // Depth-1 pages keep the relations, climbing ../ like every root asset.
    expect(detailHead).toContain('rel="service-doc" type="text/html" href="../about.html"');
    expect(detailHead).toContain('rel="describedby" type="text/markdown" href="../llms.txt"');
  });

  it("stamps every prerendered page with one route-matching canonical", async () => {
    const { DEFAULT_BASE_URL } = await import("../src/lib/site.ts");
    const canonicalLinks = (html) =>
      [
        ...html.matchAll(
          /<link\s+rel="canonical"\s+href="([^"]+)"\s*\/?>(?:\s*)/g,
        ),
      ].map((match) => match[1]);
    const pages = [
      ["index.html", `${DEFAULT_BASE_URL}/`],
      ["archive.html", `${DEFAULT_BASE_URL}/archive.html`],
      ["privacy.html", `${DEFAULT_BASE_URL}/privacy.html`],
      ["about.html", `${DEFAULT_BASE_URL}/about.html`],
    ];

    for (const [file, expected] of pages) {
      expect(
        canonicalLinks(readFileSync(path.join(outDir, file), "utf8")),
      ).toEqual([expected]);
    }
    for (const offer of index.offers) {
      const detail = readFileSync(
        path.join(outDir, "offers", `${offer.slug}.html`),
        "utf8",
      );
      expect(canonicalLinks(detail)).toEqual([
        `${DEFAULT_BASE_URL}/offers/${offer.slug}.html`,
      ]);
    }
  });

  it("stamps detail pages with summary-based meta, title, and rel=canonical (#128)", async () => {
    const { DEFAULT_BASE_URL } = await import("../src/lib/site.ts");
    const { offerMetaDescription } = await import("../src/lib/offerDetails.ts");
    const details = JSON.parse(
      readFileSync(path.join(APP_ROOT, "src/data/details.json"), "utf8"),
    );
    const offer =
      index.offers.find((o) => details[o.slug]?.summary) ?? index.offers[0];
    const detail = readFileSync(
      path.join(outDir, "offers", `${offer.slug}.html`),
      "utf8",
    );
    // Attribute-escaped exactly as prerender's htmlAttr() writes it: a
    // summary may quote a post (#748), and its quotes are escaped.
    const expected = offerMetaDescription(offer, details[offer.slug])
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
    expect(detail).toContain(`<title>${offer.title} · Free AI Credits</title>`);
    expect(detail).toContain(`content="${expected}"`);
    expect(detail).toContain(
      `<link rel="canonical" href="${DEFAULT_BASE_URL}/offers/${offer.slug}.html" />`,
    );
    const shot = details[offer.slug]?.social_proof?.find(
      (p) => p.type === "screenshot",
    );
    if (shot) {
      expect(detail).toContain(`src="../${shot.image}"`);
    }
  });

  it("stamps every generated head with one complete social metadata set", async () => {
    const { DEFAULT_BASE_URL } = await import("../src/lib/site.ts");
    const { offerMetaDescription } = await import("../src/lib/offerDetails.ts");
    const details = JSON.parse(
      readFileSync(path.join(APP_ROOT, "src/data/details.json"), "utf8"),
    );
    const pages = [
      {
        file: "index.html",
        title: "Free AI Credits",
        description:
          "Every currently-claimable free AI credit offer, labeled with review status, evidence level, and sign-up need, on one fast page.",
        canonical: `${DEFAULT_BASE_URL}/`,
        type: "website",
      },
      {
        file: "archive.html",
        title: "Offer Archive · Free AI Credits",
        description:
          "Reference archive of expired free AI credit offers, kept newest-first with their original terms.",
        canonical: `${DEFAULT_BASE_URL}/archive.html`,
        type: "website",
      },
      {
        file: "privacy.html",
        title: "Privacy Policy · Free AI Credits",
        description:
          "How the Free AI Credits site handles data: consent-gated anonymized analytics, no accounts, no personal data stored on this site.",
        canonical: `${DEFAULT_BASE_URL}/privacy.html`,
        type: "website",
      },
      {
        file: "about.html",
        title: "About · Free AI Credits",
        description:
          "What Free AI Credits is, how the listings are verified, and what the numbers mean.",
        canonical: `${DEFAULT_BASE_URL}/about.html`,
        type: "website",
      },
      ...index.offers.map((offer) => ({
        file: path.join("offers", `${offer.slug}.html`),
        title: `${offer.title} · Free AI Credits`,
        description: offerMetaDescription(offer, details[offer.slug]),
        canonical: `${DEFAULT_BASE_URL}/offers/${offer.slug}.html`,
        type: "article",
      })),
    ];
    const image = `${DEFAULT_BASE_URL}/og.png`;
    for (const page of pages) {
      const html = readFileSync(path.join(outDir, page.file), "utf8");
      expect(html).toContain(`<title>${htmlAttr(page.title)}</title>`);
      expect(canonicalValues(html)).toEqual([page.canonical]);
      const expected = {
        "og:title": page.title,
        "og:description": page.description,
        "og:url": page.canonical,
        "og:type": page.type,
        "og:site_name": "Free AI Credits",
        "og:image": image,
      };
      for (const property of OG_PROPERTIES) {
        expect(metaContents(html, "property", property)).toEqual([
          htmlAttr(expected[property]),
        ]);
      }
      expect(metaContents(html, "property", "og:image:width")).toEqual([
        "1200",
      ]);
      expect(metaContents(html, "property", "og:image:height")).toEqual([
        "630",
      ]);
      expect(metaContents(html, "property", "og:image:type")).toEqual([
        "image/png",
      ]);
      const expectedTwitter = {
        "twitter:card": "summary_large_image",
        "twitter:title": page.title,
        "twitter:description": page.description,
        "twitter:image": image,
      };
      for (const name of TWITTER_PROPERTIES) {
        expect(metaContents(html, "name", name)).toEqual([
          htmlAttr(expectedTwitter[name]),
        ]);
      }
    }
  });

  it("keeps the complete production fallback metadata in the Vite shell", () => {
    const shell = readFileSync(path.join(APP_ROOT, "index.html"), "utf8");
    const canonical = "https://freetokens.custats.info/";
    const description =
      "Every currently-claimable free AI credit offer, labeled with review status, evidence level, and sign-up need, on one fast page.";
    const image = "https://freetokens.custats.info/og.png";
    const expectedProperties = {
      "og:title": "Free AI Credits",
      "og:description": description,
      "og:url": canonical,
      "og:type": "website",
      "og:site_name": "Free AI Credits",
      "og:image": image,
    };
    for (const [property, value] of Object.entries(expectedProperties)) {
      expect(metaContents(shell, "property", property)).toEqual([
        htmlAttr(value),
      ]);
    }
    expect(metaContents(shell, "property", "og:image:width")).toEqual(["1200"]);
    expect(metaContents(shell, "property", "og:image:height")).toEqual(["630"]);
    expect(metaContents(shell, "property", "og:image:type")).toEqual([
      "image/png",
    ]);
    const expectedTwitter = {
      "twitter:card": "summary_large_image",
      "twitter:title": "Free AI Credits",
      "twitter:description": description,
      "twitter:image": image,
    };
    for (const [name, value] of Object.entries(expectedTwitter)) {
      expect(metaContents(shell, "name", name)).toEqual([htmlAttr(value)]);
    }
    expect(canonicalValues(shell)).toEqual([canonical]);
    expect(shell.match(/free-ai-credits:social-meta:start/g)).toHaveLength(1);
    expect(shell.match(/free-ai-credits:social-meta:end/g)).toHaveLength(1);
  });

  it("keeps a single metadata shape in the Vite shell and prerendered home", () => {
    const shell = readFileSync(path.join(APP_ROOT, "index.html"), "utf8");
    const home = readFileSync(path.join(outDir, "index.html"), "utf8");
    expect(headShape(shell)).toEqual({
      lang: ["en"],
      charset: 1,
      viewport: 1,
      description: 1,
      canonical: 1,
      og: [1, 1, 1, 1, 1, 1],
      twitter: [1, 1, 1, 1],
    });
    expect(headShape(home)).toEqual(headShape(shell));
  });

  it("removes duplicate description and canonical tags from a prerender template", async () => {
    const indexPath = path.join(outDir, "index.html");
    const shell = readFileSync(indexPath, "utf8");
    writeFileSync(
      indexPath,
      shell.replace(
        "</head>",
        '    <meta name="description" content="stale description" />\n' +
          '    <link rel="canonical" href="https://example.test/stale/" />\n' +
          "</head>",
      ),
    );
    await prerender(outDir);
    const home = readFileSync(indexPath, "utf8");
    const description =
      "Every currently-claimable free AI credit offer, labeled with review status, evidence level, and sign-up need, on one fast page.";
    expect(metaContents(home, "name", "description")).toEqual([
      htmlAttr(description),
    ]);
    expect(canonicalValues(home)).toEqual(["https://freetokens.custats.info/"]);
  });

  it(
    "does not duplicate metadata when prerender runs again",
    async () => {
      const files = [
        "index.html",
        "archive.html",
        "privacy.html",
        "about.html",
        ...index.offers.map((offer) =>
          path.join("offers", `${offer.slug}.html`),
        ),
      ];
      // The synthetic-data test above intentionally changes this shared output;
      // reset it to the default dataset before comparing two real prerenders.
      await prerender(outDir);
      const before = files.map((file) =>
        readFileSync(path.join(outDir, file), "utf8"),
      );
      await prerender(outDir);
      const after = files.map((file) =>
        readFileSync(path.join(outDir, file), "utf8"),
      );
      expect(after).toEqual(before);
      for (const html of after) {
        expect(metaContents(html, "property", "og:title")).toHaveLength(1);
        expect(metaContents(html, "property", "og:description")).toHaveLength(
          1,
        );
        expect(metaContents(html, "property", "og:url")).toHaveLength(1);
        expect(metaContents(html, "name", "twitter:card")).toHaveLength(1);
      }
    },
  );
});
