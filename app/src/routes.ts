// One route per static document the site serves (issue #123). Kept out of
// App.tsx so the component file stays fast-refresh clean.

/** One route per static document the site serves (issue #123). */
export type Route =
  | { page: "home" }
  | { page: "archive" }
  | { page: "unverified" }
  | { page: "lead"; slug: string }
  | { page: "deals" }
  | { page: "deal"; slug: string }
  | { page: "hackathons" }
  | { page: "startup-credits" }
  | { page: "ended" }
  | { page: "privacy" }
  | { page: "about" }
  | { page: "newsletter" }
  | { page: "detail"; slug: string };

/**
 * Client-side route resolution: the prerenderer stamps data-page / data-slug
 * onto the #root mount of every generated document, so the same bundle
 * hydrates whichever page it ships with. Defaults to home (jsdom tests,
 * missing attribute) — an unknown slug resolves INSIDE OfferDetailPage as a
 * graceful not-found state, never a blank hydration error.
 */
export function resolveRoute(doc?: Document): Route {
  const scope = doc ?? (typeof document !== "undefined" ? document : undefined);
  const root = scope?.getElementById("root");
  switch (root?.dataset.page) {
    case "archive":
      return { page: "archive" };
    case "unverified":
      return { page: "unverified" };
    case "lead":
      return { page: "lead", slug: root?.dataset.slug ?? "" };
    case "deals":
      return { page: "deals" };
    case "deal":
      return { page: "deal", slug: root?.dataset.slug ?? "" };
    case "hackathons":
      return { page: "hackathons" };
    case "startup-credits":
      return { page: "startup-credits" };
    case "ended":
      return { page: "ended" };
    case "privacy":
      return { page: "privacy" };
    case "about":
      return { page: "about" };
    case "newsletter":
      return { page: "newsletter" };
    case "detail":
      return { page: "detail", slug: root?.dataset.slug ?? "" };
    default:
      return { page: "home" };
  }
}
