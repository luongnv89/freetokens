// GENERATED FILE — do not edit by hand.
// Source of truth: schemas/offers-index.schema.json (issue #120 data contract).
// Regenerate with `npm run gen:types` in app/.

/**
 * Frozen data contract (issue #120, tasks.md Task 2.1) for the GENERATED offers.json / offers.jsonl artifacts produced by app/scripts/load-offers.mjs. This governs the build OUTPUT only — schemas/offer.schema.json still governs the YAML source and does not change. The pipeline validates its own output against this schema and fails the build on mismatch.
 */
export interface OffersIndex {
  /**
   * Build timestamp, UTC, second precision with a trailing Z.
   */
  generated_at: string;
  /**
   * Total number of entries in offers (active + expired).
   */
  count: number;
  /**
   * Entries whose status is active at build time.
   */
  active_count: number;
  /**
   * Entries whose status is expired at build time.
   */
  expired_count: number;
  /**
   * All validated offers, newest-added first, then newest-verified, ties by slug ascending. Expired entries are retained and flagged, never dropped.
   */
  offers: Offer[];
  /**
   * Curated 'Always free' shelf (#612): offer slugs from config/always-free.yaml in the curator's order. Every slug names an offer in offers; the home page shows only the ones that are active and not verification: unverified.
   */
  always_free?: string[];
  /**
   * Deals (#809): time-limited DISCOUNTS on paid AI products, kept apart from the free offers. Never counted in count / active_count / expired_count, never in offers, offers.jsonl, search, the feed or offer pages. Only deals still running at build time are listed (a deal is hidden from the day after its expiry_date), soonest-ending first. Every entry carries kind: deal.
   */
  deals?: Deal[];
  /**
   * Hackathons (#848): upcoming hackathons (AI/ML, LLM/agents, developer tools) with prizes or API credits, kept apart from the free offers. Never counted in count / active_count / expired_count, never in offers, offers.jsonl, search, the feed or offer pages. Only events still open at build time are listed (hidden from the day after registration_deadline, or end_date when the deadline is null), nearest closing day first. Every entry carries kind: hackathon.
   */
  hackathons?: Hackathon[];
}
/**
 * One offer entry in the generated index. Mirrors the YAML source fields plus the slug and the build-time-computed status.
 */
export interface Offer {
  /**
   * File name of the source offers/<slug>.yaml without extension.
   */
  slug: string;
  /**
   * Human-readable offer name shown on cards.
   */
  title: string;
  /**
   * Company or product offering the credit.
   */
  provider: string;
  /**
   * Offer category badge.
   */
  category:
    | "api_provider"
    | "coding"
    | "image"
    | "voice"
    | "video"
    | "ambassador"
    | "startup_program"
    | "student"
    | "oss_program";
  /**
   * Free value in human terms, e.g. '$300 in credits'.
   */
  amount: string;
  /**
   * Date the offer stops being claimable, YYYY-MM-DD. Null means ongoing.
   */
  expiry_date: string | null;
  /**
   * Official provider page describing the offer.
   */
  source_url: string;
  /**
   * Date the curator last verified the offer is live, YYYY-MM-DD.
   */
  verified_date: string;
  /**
   * Date the offer's YAML first entered git history, YYYY-MM-DD; feeds the default ranking's newness signal. Null when the build has no git history (shallow clone). Always emitted by the loader; optional so older payloads stay valid.
   */
  added_date?: string | null;
  /**
   * How the listing was checked.
   */
  verification: "social_proof" | "unverified";
  /**
   * Curator testing state, separate from evidence verification and build-time expiry.
   */
  review_status: "verified" | "unverified" | "under-review" | "to-be-verified";
  /**
   * Whether claiming needs an account.
   */
  signup: "none" | "required";
  /**
   * Build-time expiry verdict (ADR 0001): computed against the BUILD clock, never a client clock.
   */
  status: "active" | "expired";
  /**
   * Present only on community entries (#748): a promo code or giveaway a person shared, NOT verified by freetokens. Absent on regular offers.
   */
  listing_type?: "community";
  community?: Community;
}
/**
 * Community listing details (#748), re-nested from the flat offers/*.yaml keys. Facts are quoted from the post; keys the post did not state are absent.
 */
export interface Community {
  /**
   * promo_code = a code anyone can redeem; giveaway = codes handed out to people who enter.
   */
  subtype: "promo_code" | "giveaway";
  /**
   * Who added the entry.
   */
  added_by: "luong";
  shared_by: SharedBy;
  /**
   * promo_code subtype: the code as the post gives it.
   */
  promo_code?: string;
  /**
   * giveaway subtype: how many codes the post gives away.
   */
  codes_available?: number;
  /**
   * giveaway subtype: the day entries close, YYYY-MM-DD (equals expiry_date).
   */
  entries_close?: string;
  /**
   * The post's time zone quoted, or 'no time zone given'.
   */
  timezone_note?: string;
}
/**
 * Who shared a community entry, and where.
 */
export interface SharedBy {
  /**
   * Bare account handle of the poster (no @).
   */
  handle: string;
  /**
   * Poster's display name, when the post shows one.
   */
  name?: string;
  /**
   * Link to the post (the entry's source_url).
   */
  post_url: string;
  /**
   * Date of the post, YYYY-MM-DD.
   */
  post_date: string;
}
/**
 * One running deal in the generated index (#809): the deals/<slug>.yaml fields plus kind and slug. Mirrors schemas/deal.schema.json.
 */
export interface Deal {
  /**
   * Always 'deal': marks the entry as a paid discount, never a free offer.
   */
  kind: "deal";
  /**
   * File name of the source deals/<slug>.yaml without extension.
   */
  slug: string;
  /**
   * Deal name as shown on cards, e.g. 'Example AI Pro — Black Friday'.
   */
  title: string;
  /**
   * Vendor selling the discounted product.
   */
  provider: string;
  /**
   * Deal scope: ai_subscription = AI chat assistant subscriptions; coding_agent = coding agents and AI IDEs; ai_tool_api = AI tools and APIs; agent_compute = sandboxes, cloud VMs and compute for agents. Anything else is out of scope and rejected.
   */
  category: "ai_subscription" | "coding_agent" | "ai_tool_api" | "agent_compute";
  /**
   * The discount exactly as the official page states it, e.g. '50% off the first year'.
   */
  discount: string;
  /**
   * Optional: the regular price, only when the official page shows it.
   */
  regular_price?: string;
  /**
   * Optional: the discounted price, only when the official page shows it. Must contain a non-zero digit (a deal is never free).
   */
  deal_price?: string;
  /**
   * Optional: the code to enter at checkout.
   */
  promo_code?: string;
  /**
   * The sale event the deal belongs to (config/occasions.yaml names the windows).
   */
  occasion: "black_friday" | "cyber_monday" | "christmas_new_year" | "other";
  /**
   * Optional: first day of the deal, YYYY-MM-DD. Not after expiry_date.
   */
  start_date?: string;
  /**
   * Last day of the deal, YYYY-MM-DD. Required and never null: a deal must end. Hidden at build time from the next day on.
   */
  expiry_date: string;
  /**
   * Optional: set when the official page states no end date and the occasion window end was used instead; says so in plain words.
   */
  expiry_note?: string;
  /**
   * The vendor's own page showing the discount (and its end date when stated).
   */
  source_url: string;
  /**
   * Day the deal was last checked on source_url, YYYY-MM-DD. Never in the future.
   */
  verified_date: string;
  /**
   * Present (and true) only on a featured deal (#815): pinned above the others on /deals.html with a 'Featured' label. Still a paid discount, never a free offer. Absent means not featured.
   */
  featured?: true;
  /**
   * Optional: one or two sentences of terms quoted or closely paraphrased from the official page (who qualifies, which plan).
   */
  description?: string;
}
/**
 * One open hackathon in the generated index (#848): the hackathons/<slug>.yaml fields plus kind and slug, with location always present (null for online events). Mirrors schemas/hackathon.schema.json.
 */
export interface Hackathon {
  /**
   * Always 'hackathon': marks the entry as an event, never a free offer.
   */
  kind: "hackathon";
  /**
   * File name of the source hackathons/<slug>.yaml without extension.
   */
  slug: string;
  /**
   * Event name as the event page states it.
   */
  title: string;
  /**
   * Who runs the event, as the event page names it.
   */
  organizer: string;
  /**
   * The event's own page (the card's outbound link).
   */
  url: string;
  /**
   * online = fully remote; in-person = on site only; hybrid = both.
   */
  format: "online" | "in-person" | "hybrid";
  /**
   * Where an in-person or hybrid event happens; required (never null) for those formats and null or absent for online events.
   */
  location: {
    /**
     * City as the page states it, or "unknown".
     */
    city: string;
    /**
     * Country as the page states it, or "unknown".
     */
    country: string;
    /**
     * World region used by the region filter on /hackathons.html.
     */
    region: "europe" | "north-america" | "latin-america" | "asia" | "africa" | "middle-east" | "oceania";
  } | null;
  /**
   * First day of the event, YYYY-MM-DD, or null when the page does not state it. Not after end_date.
   */
  start_date: string | null;
  /**
   * Last day of the event (or of the submission period), YYYY-MM-DD, or null when the page does not state it.
   */
  end_date: string | null;
  /**
   * Last day to register, YYYY-MM-DD, or null when the page does not state it. Not after end_date. At least one of registration_deadline and end_date must be set: the build hides the event the day after registration_deadline, or after end_date when the deadline is null.
   */
  registration_deadline: string | null;
  /**
   * Short theme tags taken from the event page, e.g. ["AI agents", "Developer tools"].
   *
   * @minItems 1
   * @maxItems 6
   */
  themes:
    | [string]
    | [string, string]
    | [string, string, string]
    | [string, string, string, string]
    | [string, string, string, string, string]
    | [string, string, string, string, string, string];
  /**
   * Prizes quoted from the event page.
   */
  prizes: {
    /**
     * Per-place prize lines quoted verbatim, e.g. "First Place: $5,000 USD". Empty when the page lists none.
     *
     * @maxItems 8
     */
    lines:
      | []
      | [string]
      | [string, string]
      | [string, string, string]
      | [string, string, string, string]
      | [string, string, string, string, string]
      | [string, string, string, string, string, string]
      | [string, string, string, string, string, string, string]
      | [string, string, string, string, string, string, string, string];
    /**
     * The total prize pool as the page states it, or "unknown".
     */
    total: string;
  };
  /**
   * Optional: API or cloud credits for participants, quoted from the page. Omit when the page names none.
   */
  credits?: string;
  /**
   * Who may enter, quoted from the page, or "unknown".
   */
  eligibility: string;
  /**
   * The rule on pre-existing work, quoted from the page, or "unknown".
   */
  existing_work_rule: string;
  /**
   * The page the facts were checked on (the event page or its rules page).
   */
  source_url: string;
  /**
   * Day the event was last checked on source_url, YYYY-MM-DD. Never in the future.
   */
  verified_at: string;
}
