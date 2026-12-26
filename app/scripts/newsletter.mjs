// Newsletter signup config (#1015): reads config/newsletter.yaml and the
// newest digests/<date>.md at build time. vite.config.ts and prerender.mjs
// both inline the result as __FT_NEWSLETTER__, so the prerendered and hydrated
// markup agree. With no form_action the result is null, and every consumer
// (form, page, links, sitemap entry, CSP) emits nothing.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const KEYS = ["provider", "form_action", "email_field", "hidden_fields"];
const FIELD_NAME = /^[A-Za-z0-9_.[\]-]+$/;
const SECRET_NAME = /api[_-]?key|secret|token|password/i;

/**
 * Per provider: the default email input name, the domains its form URL may
 * live on, and the extra origins its confirmation redirect may use (Chrome
 * applies CSP form-action to the redirect after a POST as well).
 */
export const PROVIDERS = {
  kit: {
    emailField: "email_address",
    domains: ["kit.com", "convertkit.com"],
    redirects: ["https://*.kit.com", "https://*.convertkit.com"],
  },
  buttondown: {
    emailField: "email",
    domains: ["buttondown.com", "buttondown.email"],
    redirects: ["https://buttondown.com", "https://buttondown.email"],
  },
  other: { emailField: "email", domains: null, redirects: [] },
};

function scalar(raw) {
  const value = raw.trim();
  const quoted = /^(["'])(.*?)\1\s*(?:#.*)?$/.exec(value);
  if (quoted) return quoted[2];
  const plain = value.replace(/(^|\s)#.*$/, "").trim();
  return plain === "null" || plain === "~" ? "" : plain;
}

/** Parse the flat `key: value` file, plus one indented block of hidden_fields. */
export function parseNewsletterConfig(text, filename = "newsletter.yaml") {
  const fail = (message) => {
    throw new Error(`${filename}: ${message}`);
  };
  const config = { hidden_fields: {} };
  const seen = new Set();
  let inHidden = false;
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.trim().startsWith("#")) return;
    const match = /^( {2})?([^\s:]+):(?:\s+(.*))?$/.exec(line);
    if (!match || (match[1] && !inHidden)) {
      fail(`line ${i + 1}: expected "key: value"`);
    }
    const [, indent, key, raw = ""] = match;
    const value = scalar(raw);
    if (/^["']/.test(value)) fail(`line ${i + 1}: unbalanced quotes`);
    const id = indent ? `hidden_fields.${key}` : key;
    if (seen.has(id)) fail(`line ${i + 1}: duplicate key ${id}`);
    seen.add(id);
    if (indent) {
      if (!FIELD_NAME.test(key)) fail(`invalid hidden field name ${key}`);
      if (SECRET_NAME.test(key)) {
        fail(`hidden field ${key} looks like a secret; form fields are public`);
      }
      config.hidden_fields[key] = value;
      return;
    }
    if (!KEYS.includes(key)) {
      fail(`unknown key ${key}; expected ${KEYS.join(", ")}`);
    }
    inHidden = key === "hidden_fields";
    if (!inHidden) config[key] = value;
    else if (value && value !== "{}") {
      fail("hidden_fields must be an indented list of name: value lines");
    }
  });

  if (!config.form_action) return null;

  const provider = Object.hasOwn(PROVIDERS, config.provider ?? "")
    ? PROVIDERS[config.provider]
    : fail(`provider must be one of ${Object.keys(PROVIDERS).join(", ")}`);
  let url;
  try {
    url = new URL(config.form_action);
  } catch {
    fail("form_action must be an absolute https URL");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    fail("form_action must be an https URL without credentials");
  }
  if (SECRET_NAME.test(url.search)) {
    fail("form_action looks like it carries a secret; the URL is public");
  }
  // The origin goes into the CSP, where these characters would end the
  // directive or the attribute.
  if (!/^[a-z0-9.-]+(:\d+)?$/.test(url.host)) {
    fail("form_action has an invalid host");
  }
  if (
    provider.domains &&
    !provider.domains.some(
      (d) => url.hostname === d || url.hostname.endsWith(`.${d}`),
    )
  ) {
    fail(
      `form_action must be on ${provider.domains.join(" or ")} for provider ${config.provider}`,
    );
  }
  const emailField = config.email_field || provider.emailField;
  if (!FIELD_NAME.test(emailField)) fail("email_field is not a field name");
  if (Object.hasOwn(config.hidden_fields, emailField)) {
    fail(`hidden field ${emailField} has the same name as the email field`);
  }
  return {
    provider: config.provider,
    action: url.href,
    emailField,
    hidden: Object.entries(config.hidden_fields),
  };
}

const LINK = /\[((?:\\.|[^\]\\])*)\]\((https:\/\/[^\s)]+)\)/g;
const unescape = (text) => text.replace(/\\([\\[\]*_`<>])/g, "$1");

/** Text with links as an array of strings and [label, href] pairs. */
function inline(text) {
  const out = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    if (match.index > last) out.push(unescape(text.slice(last, match.index)));
    out.push([unescape(match[1]), match[2]]);
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push(unescape(text.slice(last)));
  return out;
}

/** Only the markdown scripts/weekly_digest.py writes: headings, lists, paragraphs. */
export function parseDigest(markdown) {
  const blocks = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const heading = /^(#{1,2}) (.*)$/.exec(line);
    const item = /^(-|\d+\.) (.*)$/.exec(line);
    if (heading) {
      blocks.push({
        type: heading[1] === "#" ? "title" : "heading",
        items: [inline(heading[2])],
      });
    } else if (item) {
      const type = item[1] === "-" ? "ul" : "ol";
      const previous = blocks.at(-1);
      if (previous?.type === type) previous.items.push(inline(item[2]));
      else blocks.push({ type, items: [inline(item[2])] });
    } else {
      blocks.push({ type: "p", items: [inline(line)] });
    }
  }
  return blocks;
}

function latestDigest(dir) {
  if (!existsSync(dir)) return [];
  const newest = readdirSync(dir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name))
    .sort()
    .at(-1);
  return newest ? parseDigest(readFileSync(path.join(dir, newest), "utf8")) : [];
}

/**
 * The build's newsletter settings, or null when signup is off. The
 * NEWSLETTER_CONFIG env var points a test or preview build at another file.
 */
export function loadNewsletter(
  file = process.env.NEWSLETTER_CONFIG ||
    path.join(ROOT, "config", "newsletter.yaml"),
  digestDir = path.join(ROOT, "digests"),
) {
  if (!existsSync(file)) return null;
  const config = parseNewsletterConfig(readFileSync(file, "utf8"), file);
  return config && { ...config, sample: latestDigest(digestDir) };
}

/** Let the signup form, and nothing else, post to the provider. */
export function allowFormAction(text, newsletter) {
  if (!newsletter) return text;
  const sources = new Set([
    new URL(newsletter.action).origin,
    ...PROVIDERS[newsletter.provider].redirects,
  ]);
  return text.replace(
    /form-action 'self'[^;"\n]*/g,
    () => `form-action 'self' ${[...sources].join(" ")}`,
  );
}
