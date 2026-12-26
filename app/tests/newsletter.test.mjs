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
const yaml = (provider, action, rest = "") =>
  `provider: ${provider}\nform_action: "${action}"\n${rest}`;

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
      emailField: "email_address",
      hidden: [],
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
});

describe("CSP form-action", () => {
  const csp = "base-uri 'self'; form-action 'self'; object-src 'none'";

  it("opens only the configured provider, and re-running changes nothing", () => {
    const kit = parseNewsletterConfig(yaml("kit", KIT));
    const once = allowFormAction(csp, kit);
    expect(once).toBe(
      "base-uri 'self'; form-action 'self' https://app.kit.com https://*.kit.com https://*.convertkit.com; object-src 'none'",
    );
    expect(allowFormAction(once, kit)).toBe(once);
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

  async function prerender(name, action) {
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
    writeFileSync(config, yaml("kit", action));
    // Left over from an earlier build with signup on.
    writeFileSync(path.join(dist, "newsletter.html"), "stale");
    await promisify(execFile)(
      process.execPath,
      ["scripts/prerender.mjs", "--dist", dist, "--data", data],
      { cwd: APP_ROOT, env: { ...process.env, NEWSLETTER_CONFIG: config } },
    );
    return dist;
  }

  let on;
  let off;
  beforeAll(async () => {
    [on, off] = await Promise.all([prerender("on", KIT), prerender("off", "")]);
  }, 120_000);
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  const read = (dist, file) => readFileSync(path.join(dist, file), "utf8");
  const parse = (html) => new DOMParser().parseFromString(html, "text/html");

  it("emits no form, page, link or CSP change while form_action is empty", () => {
    expect(existsSync(path.join(off, "newsletter.html"))).toBe(false);
    expect(read(off, "sitemap.xml")).not.toContain("newsletter");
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
      expect(html, page).toContain("form-action 'self' https://app.kit.com ");
    }
    expect(read(on, "_headers")).toContain(
      "form-action 'self' https://app.kit.com ",
    );
    expect(read(on, "sitemap.xml")).toContain("/newsletter.html</loc>");
  });

  it("places the offer-page form after the claim steps and links up a level", () => {
    const html = read(on, "offers/acme-free.html");
    expect(html.indexOf('id="nl-email"')).toBeGreaterThan(
      html.indexOf("How to claim"),
    );
    expect(html).toContain('href="../newsletter.html"');
  });

  it("tells visitors who receives the address only when signup is on", () => {
    expect(read(on, "privacy.html")).toContain("Kit");
    expect(read(on, "privacy.html")).not.toContain("no newsletter sign-ups");
    expect(read(off, "privacy.html")).toContain("no newsletter sign-ups");
  });
});
