import type { Newsletter } from "../src/types/newsletter.ts";

export function loadNewsletter(
  file?: string,
  digestDir?: string,
): Newsletter | null;
