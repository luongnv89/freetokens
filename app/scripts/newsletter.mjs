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
const KEYS = [
  "provider",
  "form_action",
  "privacy_url",
  "email_field",
  "hidden_fields",
  "redirect_hosts",
];
const BLOCKS = ["hidden_fields", "redirect_hosts"];
const FIELD_NAME = /^[A-Za-z0-9_.[\]-]+$/;
// "key" and "sig" must be whole words ("monkey" is a fine username), "sk_" must
// start one ("task_list" is fine), and the plural "tokens" is allowed on its own
// because it is part of this site's name.
const SECRET =
  /(?:api|access|private|auth)[_-]?key|(?<![a-z])(?:key|sig)(?![a-z])|(?<![a-z0-9])sk_|secret|access[_-]?tokens|token(?!s)|password/i;

/** Percent-decodes first; a stray "%" is left as it is instead of throwing. */
const looksSecret = (text) =>
  SECRET.test(
    text.replace(/%([0-9a-f]{2})/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    ),
  );

// Dot-separated, non-empty labels ending in a letters-only TLD: no wildcard,
// IP address or localhost.
const PUBLIC_HOST =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?!localhost\b)[a-z]{2,}(?::\d+)?$/;

/**
 * Per provider: the default email input name, and the domains its form and
 * privacy policy URLs may live on.
 */
export const PROVIDERS = {
  kit: {
    emailField: "email_address",
    domains: ["kit.com", "convertkit.com"],
  },
  buttondown: {
    emailField: "email",
    domains: ["buttondown.com", "buttondown.email"],
  },
  other: { emailField: "email", domains: null },
};

function scalar(raw) {
  const value = raw.trim();
  const quoted = /^(["'])(.*?)\1\s*(?:#.*)?$/.exec(value);
  if (quoted) return quoted[2];
  const plain = value.replace(/(^|\s)#.*$/, "").trim();
  return plain === "null" || plain === "~" ? "" : plain;
}

/**
 * Parse the flat `key: value` file, plus two indented blocks: hidden_fields
 * (`name: value` lines) and redirect_hosts (`- origin` lines).
 */
export function parseNewsletterConfig(text, filename = "newsletter.yaml") {
  const fail = (message) => {
    throw new Error(`${filename}: ${message}`);
  };
  const config = { hidden_fields: {}, redirect_hosts: [] };
  const seen = new Set();
  let block = "";
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.trim().startsWith("#")) return;
    const item = /^ {2}- +(.*)$/.exec(line);
    if (item && block === "redirect_hosts") {
      config.redirect_hosts.push(scalar(item[1]));
      return;
    }
    const match = /^( {2})?([^\s:]+):(?:\s+(.*))?$/.exec(line);
    if (!match || (match[1] && block !== "hidden_fields")) {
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
      if (looksSecret(key) || looksSecret(value)) {
        fail(`hidden field ${key} looks like a secret; form fields are public`);
      }
      config.hidden_fields[key] = value;
      return;
    }
    if (!KEYS.includes(key)) {
      fail(`unknown key ${key}; expected ${KEYS.join(", ")}`);
    }
    block = BLOCKS.includes(key) ? key : "";
    if (!block) config[key] = value;
    else if (value && value !== (key === "hidden_fields" ? "{}" : "[]")) {
      fail(`${key} must be a block of lines indented by two spaces`);
    }
  });

  if (!config.form_action) return null;

  const provider = Object.hasOwn(PROVIDERS, config.provider ?? "")
    ? PROVIDERS[config.provider]
    : fail(`provider must be one of ${Object.keys(PROVIDERS).join(", ")}`);
  const httpsUrl = (name, value) => {
    let url;
    try {
      url = new URL(value);
    } catch {
      fail(`${name} must be an absolute https URL`);
    }
    if (url.protocol !== "https:" || url.username || url.password) {
      fail(`${name} must be an https URL without credentials`);
    }
    if (looksSecret(url.pathname + url.search + url.hash)) {
      fail(`${name} looks like it carries a secret; the URL is public`);
    }
    // Origins go into the CSP, where other characters would end the directive
    // or the attribute, and "*" would be a wildcard.
    if (!PUBLIC_HOST.test(url.host)) {
      fail(`${name} has an invalid host`);
    }
    return url;
  };
  const providerUrl = (name, value) => {
    const url = httpsUrl(name, value);
    if (
      provider.domains &&
      !provider.domains.some(
        (d) => url.hostname === d || url.hostname.endsWith(`.${d}`),
      )
    ) {
      fail(
        `${name} must be on ${provider.domains.join(" or ")} for provider ${config.provider}`,
      );
    }
    return url;
  };
  const url = providerUrl("form_action", config.form_action);
  if (!config.privacy_url) {
    fail("privacy_url is required with form_action; the privacy page links it");
  }
  const privacyUrl = providerUrl("privacy_url", config.privacy_url);
  // Any host: a provider can redirect to a thank-you page elsewhere.
  for (const host of config.redirect_hosts) {
    if (httpsUrl("redirect_hosts", host).origin !== host) {
      fail(`redirect_hosts entry ${host} must be an exact origin, no path`);
    }
  }
  const emailField = config.email_field || provider.emailField;
  if (!FIELD_NAME.test(emailField)) fail("email_field is not a field name");
  if (Object.hasOwn(config.hidden_fields, emailField)) {
    fail(`hidden field ${emailField} has the same name as the email field`);
  }
  return {
    provider: config.provider,
    action: url.href,
    privacyUrl: privacyUrl.href,
    emailField,
    hidden: Object.entries(config.hidden_fields),
    redirectHosts: config.redirect_hosts,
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

/**
 * Let the signup form post to the form_action origin and nowhere else.
 * redirect_hosts are added because Chrome applies form-action to the redirect
 * after a POST as well.
 */
export function allowFormAction(text, newsletter) {
  if (!newsletter) return text;
  const sources = new Set([
    new URL(newsletter.action).origin,
    ...newsletter.redirectHosts,
  ]);
  return text.replace(
    /form-action 'self'[^;"\n]*/g,
    () => `form-action 'self' ${[...sources].join(" ")}`,
  );
}
