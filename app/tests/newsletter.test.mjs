import { execFile } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  allowFormAction,
  loadNewsletter,
  parseDigest,
  parseNewsletterConfig,
} from "../scripts/newsletter.mjs";

// Newsletter signup config, sample issue and build output (#1015).
const APP_ROOT = path.resolve(import.meta.dirname, "..");
const KIT = "https://app.kit.com/forms/123456/subscriptions";
const BUTTONDOWN = "https://buttondown.com/api/emails/embed-subscribe/example";
const POLICY = {
  kit: "https://kit.com/privacy",
  buttondown: "https://buttondown.com/legal/privacy",
};
const yaml = (provider, action, rest = "") =>
  `provider: ${provider}\nform_action: "${action}"\nprivacy_url: ${POLICY[provider] ?? "https://example.com/privacy"}\n${rest}`;
const redirects = (...hosts) =>
  `redirect_hosts:\n${hosts.map((h) => `  - "${h}"\n`).join("")}`;

describe("config/newsletter.yaml parsing", () => {
  it("the committed file parses", () => {
    expect(() => loadNewsletter()).not.toThrow();
  });

  it("is off while form_action is empty, or the file is missing", () => {
    expect(parseNewsletterConfig(yaml("kit", ""))).toBeNull();
    expect(parseNewsletterConfig("provider: kit\nform_action:\n")).toBeNull();
    expect(
      parseNewsletterConfig("provider: kit\nform_action: null # later\n"),
    ).toBeNull();
    expect(loadNewsletter("/nonexistent/newsletter.yaml")).toBeNull();
  });

  it("fills in each provider's email field and keeps hidden fields", () => {
    expect(parseNewsletterConfig(yaml("kit", KIT))).toEqual({
      provider: "kit",
      action: KIT,
      privacyUrl: POLICY.kit,
      emailField: "email_address",
      hidden: [],
      redirectHosts: [],
    });
    const config = parseNewsletterConfig(
      yaml(
        "buttondown",
        BUTTONDOWN,
        '# note\nhidden_fields:\n  tag: "website" # why\n  embed: 1\n',
      ),
    );
    expect(config.emailField).toBe("email");
    expect(config.hidden).toEqual([
      ["tag", "website"],
      ["embed", "1"],
    ]);
    expect(
      parseNewsletterConfig(
        yaml("other", "https://forms.example.com/x", "email_field: mail\n"),
      ).emailField,
    ).toBe("mail");
  });

  it.each([
    ["unknown provider", yaml("mailcorp", KIT), /provider must be one of/],
    ["plain http", yaml("other", "http://example.com/x"), /https/],
    ["another host", yaml("kit", "https://kit.com.evil.example/x"), /must be on/],
    ["relative URL", yaml("other", "/subscribe"), /absolute https/],
    ["unknown key", yaml("kit", KIT, "api_key: abc\n"), /unknown key/],
    ["secret field", yaml("kit", KIT, "hidden_fields:\n  api_key: x\n"), /secret/],
    ["secret in URL", yaml("other", "https://x.example/s?api_key=1"), /secret/],
    ["secret in path", yaml("other", "https://x.example/token/abc"), /secret/],
    ["key in path", yaml("other", "https://x.example/key/abc"), /secret/],
    ["key in URL", yaml("other", "https://x.example/s?key=1"), /secret/],
    ["key field", yaml("kit", KIT, "hidden_fields:\n  key: x\n"), /secret/],
    ["encoded secret name", yaml("other", "https://x.example/s?api%5Fkey=1"), /secret/],
    ["encoded secret beside a stray %", yaml("other", "https://x.example/s?%6Bey=1&x=%"), /secret/],
    ["sig in URL", yaml("other", "https://x.example/s?sig=abc"), /secret/],
    ["access_token in URL", yaml("other", "https://x.example/s?access_token=1"), /secret/],
    ["access_tokens in URL", yaml("other", "https://x.example/s?access_tokens=1"), /secret/],
    ["sk_ in path", yaml("other", "https://x.example/f/sk_live_1"), /secret/],
    ["sk_ in query", yaml("other", "https://x.example/s?id=sk_live_1"), /secret/],
    ["secret field value", yaml("kit", KIT, "hidden_fields:\n  tag: sk_live_1\n"), /secret/],
    ["encoded field value", yaml("kit", KIT, 'hidden_fields:\n  next: "/x?api%5Fkey=1"\n'), /secret/],
    ["no privacy_url", `provider: kit\nform_action: ${KIT}\n`, /privacy_url/],
    [
      "another provider's privacy_url",
      `provider: buttondown\nform_action: ${BUTTONDOWN}\nprivacy_url: ${POLICY.kit}\n`,
      /privacy_url must be on/,
    ],
    ["wildcard redirect", yaml("kit", KIT, redirects("https://*.kit.com")), /invalid host/],
    ["http redirect", yaml("kit", KIT, redirects("http://kit.com")), /https/],
    ["redirect with a path", yaml("kit", KIT, redirects("https://kit.com/x")), /exact origin/],
    ["redirect with a slash", yaml("kit", KIT, redirects("https://kit.com/")), /exact origin/],
    ["bare redirect host", yaml("kit", KIT, redirects("kit.com")), /absolute https/],
    ["inline redirects", yaml("kit", KIT, "redirect_hosts: https://kit.com\n"), /indented/],
    ["open quote", yaml("kit", KIT, 'email_field: "mail\n'), /quotes/],
    [
      "hidden email field",
      yaml("kit", KIT, "hidden_fields:\n  email_address: x\n"),
      /same name/,
    ],
    ["stray indent", yaml("kit", KIT, "  tag: x\n"), /expected/],
    ["duplicate key", yaml("kit", KIT, "provider: kit\n"), /duplicate/],
  ])("rejects %s", (_name, text, message) => {
    expect(() => parseNewsletterConfig(text)).toThrow(message);
  });

  it.each([
    "localhost",
    "localhost:8443",
    "app.localhost",
    "127.0.0.1",
    "2130706433",
    "[::1]",
    "example",
    "a..example.com",
    ".example.com",
    "example.com.",
    "-a.example.com",
    "example.c0m",
  ])("rejects the host %s", (host) => {
    expect(() =>
      parseNewsletterConfig(yaml("other", `https://${host}/x`)),
    ).toThrow(/invalid host|absolute https/);
    expect(() =>
      parseNewsletterConfig(yaml("kit", KIT, redirects(`https://${host}`))),
    ).toThrow(/invalid host|absolute https/);
  });

  it("accepts subdomains, hyphens and a port", () => {
    const action = "https://my-list.eu1.example.com:8443/x";
    expect(parseNewsletterConfig(yaml("other", action)).action).toBe(action);
  });

  it("does not mistake a username or an ordinary field value for a secret", () => {
    expect(
      parseNewsletterConfig(
        yaml("kit", KIT, 'hidden_fields:\n  tag: "100% freetokens"\n'),
      ).hidden,
    ).toEqual([["tag", "100% freetokens"]]);
    for (const name of [
      "freetokens",
      "monkey",
      "keyboard-fan",
      "design",
      "task_list",
    ]) {
      const action = BUTTONDOWN.replace("example", name);
      expect(parseNewsletterConfig(yaml("buttondown", action)).action).toBe(
        action,
      );
    }
  });
});

describe("CSP form-action", () => {
  const csp = "base-uri 'self'; form-action 'self'; object-src 'none'";

  it("opens only the exact form origin, and re-running changes nothing", () => {
    const kit = parseNewsletterConfig(yaml("kit", KIT));
    const once = allowFormAction(csp, kit);
    expect(once).toBe(
      "base-uri 'self'; form-action 'self' https://app.kit.com; object-src 'none'",
    );
    expect(allowFormAction(once, kit)).toBe(once);
  });

  it("adds the listed redirect origins and no wildcard", () => {
    const config = parseNewsletterConfig(
      yaml(
        "kit",
        KIT,
        redirects("https://example.kit.com", "https://thanks.example"),
      ),
    );
    expect(allowFormAction(csp, config)).toContain(
      "form-action 'self' https://app.kit.com https://example.kit.com https://thanks.example;",
    );
  });

  it("is untouched when signup is off", () => {
    expect(allowFormAction(csp, null)).toBe(csp);
  });
});

describe("sample issue", () => {
  it("parses the digest's headings, lists, links and escapes", () => {
    expect(
      parseDigest(
        "# Title\n\nIntro \\*text\\*.\n\n## Top\n\n1. [A \\[b\\]](https://x.example/a): one.\n2. two\n\n- three\n",
      ),
    ).toEqual([
      { type: "title", items: [["Title"]] },
      { type: "p", items: [["Intro *text*."]] },
      { type: "heading", items: [["Top"]] },
      {
        type: "ol",
        items: [[["A [b]", "https://x.example/a"], ": one."], ["two"]],
      },
      { type: "ul", items: [["three"]] },
    ]);
  });

  it("never turns a non-https target into a link", () => {
    expect(parseDigest("[x](javascript:alert)")[0].items[0]).toEqual([
      "[x](javascript:alert)",
    ]);
  });
});

describe("prerendered output", { timeout: 120_000 }, () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "ft-newsletter-"));
  const offer = {
    slug: "acme-free",
    title: "Acme Free",
    provider: "Acme",
    category: "coding",
    amount: "$5 in credits",
    expiry_date: null,
    source_url: "https://acme.example/",
    verified_date: "2026-08-20",
    added_date: "2026-08-20",
    verification: "social_proof",
    review_status: "under-review",
    signup: "required",
    status: "active",
  };

  async function prerender(name, configText) {
    const dist = path.join(scratch, name);
    mkdirSync(dist);
    // The source shell minus the dev module script `vite build` moves to head.
    writeFileSync(
      path.join(dist, "index.html"),
      readFileSync(path.join(APP_ROOT, "index.html"), "utf8").replace(
        /<script type="module"[^>]*><\/script>/,
        "",
      ),
    );
    copyFileSync(
      path.join(APP_ROOT, "public/_headers"),
      path.join(dist, "_headers"),
    );
    const data = path.join(dist, "offers.json");
    writeFileSync(
      data,
      JSON.stringify({
        generated_at: "2026-08-21T06:00:00Z",
        count: 1,
        active_count: 1,
        expired_count: 0,
        offers: [offer],
        always_free: [],
        deals: [],
        hackathons: [],
      }),
    );
    const config = path.join(dist, "newsletter.yaml");
    writeFileSync(config, configText);
    // Left over from an earlier build with signup on.
    writeFileSync(path.join(dist, "newsletter.html"), "stale");
    writeFileSync(path.join(dist, "newsletter.md"), "stale");
    // The same three scripts, in the same order, as `npm run postbuild`.
    const flags = ["--dist", dist, "--data", data];
    const noDetails = ["--details", path.join(dist, "no-details.json")];
    for (const args of [
      ["scripts/prerender.mjs", ...flags],
      [
        "scripts/generate-llms.mjs",
        ...flags,
        ...noDetails,
        "--public-dir",
        path.join(dist, "public"),
      ],
      ["scripts/generate-markdown.mjs", ...flags, ...noDetails],
    ]) {
      await promisify(execFile)(process.execPath, args, {
        cwd: APP_ROOT,
        env: { ...process.env, NEWSLETTER_CONFIG: config },
      });
    }
    return dist;
  }

  let on;
  let off;
  beforeAll(async () => {
    [on, off] = await Promise.all([
      prerender(
        "on",
        readFileSync(
          path.join(import.meta.dirname, "fixtures/newsletter-on.yaml"),
          "utf8",
        ),
      ),
      prerender("off", yaml("kit", "")),
    ]);
  }, 120_000);
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  const read = (dist, file) => readFileSync(path.join(dist, file), "utf8");
  const parse = (html) => new DOMParser().parseFromString(html, "text/html");

  it("emits no form, page, link or CSP change while form_action is empty", () => {
    expect(existsSync(path.join(off, "newsletter.html"))).toBe(false);
    expect(existsSync(path.join(off, "newsletter.md"))).toBe(false);
    for (const file of ["sitemap.xml", "llms.txt", "llms-full.txt", "index.md"]) {
      expect(read(off, file), file).not.toContain("newsletter");
    }
    expect(read(off, "_headers")).toBe(
      readFileSync(path.join(APP_ROOT, "public/_headers"), "utf8"),
    );
    const pages = [
      ...readdirSync(off).filter((f) => f.endsWith(".html")),
      "offers/acme-free.html",
    ];
    expect(pages.length).toBeGreaterThan(5);
    for (const page of pages) {
      const html = read(off, page);
      expect(html, page).not.toContain("<form");
      expect(html, page).not.toContain("newsletter.html");
      expect(html, page).toContain("form-action 'self';");
    }
  });

  it("puts an accessible plain form on home, offer and newsletter pages", () => {
    for (const [page, count] of [
      ["index.html", 2],
      ["offers/acme-free.html", 2],
      ["newsletter.html", 1],
      ["about.html", 1],
    ]) {
      const html = read(on, page);
      const forms = [...parse(html).querySelectorAll("form")];
      expect(forms, page).toHaveLength(count);
      const ids = forms.map((form) => {
        expect(form.getAttribute("action")).toBe(KIT);
        expect(form.getAttribute("method")).toBe("post");
        const input = form.querySelector('input[type="email"]');
        expect(input.name).toBe("email_address");
        expect(input.getAttribute("autocomplete")).toBe("email");
        expect(input.required).toBe(true);
        expect(form.querySelector("label").getAttribute("for")).toBe(input.id);
        return input.id;
      });
      expect(new Set(ids).size, page).toBe(count);
      expect(html, page).toContain("form-action 'self' https://app.kit.com;");
    }
    expect(read(on, "_headers")).toContain(
      "form-action 'self' https://app.kit.com;",
    );
    expect(read(on, "sitemap.xml")).toContain("/newsletter.html</loc>");
  });

  it("lists the page in the llms files and gives it a Markdown twin", () => {
    for (const file of ["llms.txt", "llms-full.txt"]) {
      expect(read(on, file), file).toContain("/newsletter.html)");
    }
    expect(read(on, "newsletter.html")).toMatch(
      /<link rel="alternate" type="text\/markdown"[^>]*\/newsletter\.md"/,
    );
    const twin = read(on, "newsletter.md");
    expect(twin).toContain("# The Friday email");
    expect(twin).toContain("Sample issue");
    expect(twin).not.toContain("<form");
    expect(read(on, "index.md")).toContain("/newsletter.md)");
  });

  it("places the offer-page form after the claim steps and links up a level", () => {
    const html = read(on, "offers/acme-free.html");
    expect(html.indexOf('id="nl-email"')).toBeGreaterThan(
      html.indexOf("How to claim"),
    );
    expect(html).toContain('href="../newsletter.html"');
  });

  it("tells visitors who receives the address only when signup is on", () => {
    const text = (dist) =>
      parse(read(dist, "privacy.html")).body.textContent.replace(/\s+/g, " ");
    expect(text(on)).toContain("Kit");
    expect(text(on)).toContain("confirmation email");
    expect(text(on)).not.toContain("no newsletter sign-ups");
    expect(read(on, "privacy.html")).toContain(`href="${POLICY.kit}"`);
    expect(text(off)).toContain("no newsletter sign-ups");
    expect(text(off)).toContain("box on offer pages, saves only to your own");
    expect(read(off, "privacy.html")).not.toContain(POLICY.kit);
  });
});
