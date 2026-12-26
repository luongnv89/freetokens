// Guide pages (#1016): the startup credit stack and the ended-offers log.
// Everything is selected, summed and dated at build time by
// scripts/load-guides.mjs into src/data/guides.json (ADR 0001): this module
// only types and words it, and never looks at the visitor's clock.

export type StackLayerId = "cloud" | "models" | "data" | "tools" | "other";

export type StackOffer = {
  slug: string;
  title: string;
  provider: string;
  amount: string;
  expiry_date: string | null;
  /** Who can apply, in the offer's own checked words; null when unstated. */
  eligibility: string | null;
  /** Ambassador program: shown for reference, never counted in the total. */
  ambassador: boolean;
  /** The stated terms name an investor, accelerator or partner. */
  gated: boolean;
  /** The offer says it takes no new applications right now. */
  paused: boolean;
  /** US dollars counted in the total; null when no such figure is stated. */
  usd: number | null;
  /** What a self-funded startup can get from a gated program, if anything. */
  open_usd: number | null;
};

export type EndedOffer = {
  slug: string;
  title: string;
  provider: string;
  expiry_date: string;
  reason: string;
};

export type GuidesData = {
  generated_at: string;
  startup: {
    total_usd: number;
    /** Programs whose stated dollar amount is in the total. */
    counted: number;
    /** Live startup programs listed. */
    programs: number;
    layers: { id: StackLayerId; offers: StackOffer[] }[];
  };
  ended: {
    rechecked: number;
    pulled_30d: number;
    offers: EndedOffer[];
  };
};

export const EMPTY_GUIDES: GuidesData = {
  generated_at: "",
  startup: { total_usd: 0, counted: 0, programs: 0, layers: [] },
  ended: { rechecked: 0, pulled_30d: 0, offers: [] },
};

export const LAYER_LABELS: Record<StackLayerId, string> = {
  cloud: "Cloud and compute",
  models: "Model APIs",
  data: "Data, search and vector databases",
  tools: "Dev tools and agents",
  other: "More programs",
};

/** "$3,213,299": fixed grouping, so server and client always agree. */
export function usdLabel(usd: number): string {
  return `$${String(usd).replace(/\B(?=(\d{3})+$)/g, ",")}`;
}

/**
 * The total rounded down for the headline: whole millions, or whole $100K
 * steps below $1M. Null when even one step would overstate it.
 */
export function roundedUsdLabel(usd: number): string | null {
  if (usd >= 1_000_000) return `$${Math.floor(usd / 1_000_000)}M+`;
  if (usd >= 100_000) return `$${Math.floor(usd / 100_000) * 100}K+`;
  return null;
}

/** Page heading and document title; no figure when the total is too small. */
export function startupTitle(guides: GuidesData): string {
  const total = roundedUsdLabel(guides.startup.total_usd);
  return total
    ? `${total} in startup credits listed: how to stack them for an AI startup`
    : "How to stack free credits for an AI startup";
}

export const ENDED_TITLE = "Offers we pulled, and why";

/** Shared by each page's meta description and its JSON-LD. */
export const STARTUP_DESCRIPTION =
  "Live startup programs with free cloud, model API, data and developer-tool credits, grouped into layers, with stated amounts, who can apply and end dates.";
export const ENDED_DESCRIPTION =
  "Free AI credit offers that ended in the last 60 days, newest first, with the end date and the reason each one was pulled.";
