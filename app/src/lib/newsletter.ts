import type { Newsletter } from "../types/newsletter";

export type {
  DigestBlock,
  DigestInline,
  Newsletter,
} from "../types/newsletter";

let current: Newsletter | null = __FT_NEWSLETTER__;

/** The signup settings, or null when no form URL is configured. */
export function newsletter(): Newsletter | null {
  return current;
}

/** Test seam: vitest always builds with signup off. */
export function configureNewsletter(value: Newsletter | null): void {
  current = value;
}

/** Who receives the address, in words. */
export function newsletterRecipient(config: Newsletter): string {
  if (config.provider === "kit") return "Kit";
  if (config.provider === "buttondown") return "Buttondown";
  return new URL(config.action).hostname;
}
