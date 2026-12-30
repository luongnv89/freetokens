import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import type { OffersIndex } from "./lib/offers.ts";
import type { DetailsMap } from "./lib/offerDetails.ts";
import type { LeadsIndex } from "./lib/leads.ts";
import type { GuidesData } from "./lib/guides.ts";
import { resolveRoute } from "./routes.ts";
import { scheduleAnalyticsInit } from "./lib/analytics.ts";
import { hasDocumentModelContext, registerWebMcpTools } from "./lib/webmcp.ts";

// Keep the catalog out of the executable bundle: it changes with every offer
// while the application code does not. Resolve against this module URL so
// nested routes like /offers/<slug>.html do not request ./assets/ from
// inside /offers/. The prerendered page stays visible if the fetch fails;
// only client-side interaction stays inactive.
async function boot() {
  try {
    const catalogUrl = new URL("./data/offers.json", import.meta.url).href;
    const response = await fetch(catalogUrl, { credentials: "same-origin" });
    if (!response.ok) {
      throw new Error(`catalog request failed: ${response.status}`);
    }
    const index = (await response.json()) as OffersIndex;
    const root = document.getElementById("root")!;
    const route = resolveRoute();
    // The aggregate details map (~129 KB gzip) ships only with detail routes
    // via a route-guarded fetch, so home/archive never request it (#369).
    // On failure skip hydration entirely: hydrating without details
    // would mismatch the prerendered document, while the prerendered page
    // itself stays fully readable.
    let skipHydration = false;
    let details: DetailsMap | undefined;
    if (route.page === "detail") {
      try {
        // Static-asset fetch, same pattern as offers.json above: emitted as
        // hashed JSON, never compiled into a JS chunk — so detail-file growth
        // no longer counts against the transferred-JS ceiling (#317).
        const detailsUrl = new URL("./data/details.json", import.meta.url)
          .href;
        const dres = await fetch(detailsUrl, { credentials: "same-origin" });
        if (!dres.ok) {
          throw new Error(`details request failed: ${dres.status}`);
        }
        details = (await dres.json()) as DetailsMap;
      } catch (error) {
        // Optional data only: keep the prerendered page visible (no
        // hydration, which would mismatch), but never let details.json
        // block consent/analytics scheduling below.
        console.error(
          "Unable to load offer details; prerendered content remains available.",
          error,
        );
        skipHydration = true;
      }
    }
    // Unverified leads (#660) ship in their own JSON, fetched only on that
    // route and each lead's own page (unverified/<slug>.html); same
    // skip-hydration-on-failure rule as details above.
    let leads: LeadsIndex | undefined;
    if (route.page === "unverified" || route.page === "lead") {
      try {
        const leadsUrl = new URL("./data/unverified.json", import.meta.url)
          .href;
        const lres = await fetch(leadsUrl, { credentials: "same-origin" });
        if (!lres.ok) {
          throw new Error(`leads request failed: ${lres.status}`);
        }
        leads = (await lres.json()) as LeadsIndex;
      } catch (error) {
        console.error(
          "Unable to load unverified leads; prerendered content remains available.",
          error,
        );
        skipHydration = true;
      }
    }
    // Guide pages (#1016): their own JSON, same rule.
    let guides: GuidesData | undefined;
    if (route.page === "startup-credits" || route.page === "ended") {
      try {
        const guidesUrl = new URL("./data/guides.json", import.meta.url).href;
        const gres = await fetch(guidesUrl, { credentials: "same-origin" });
        if (!gres.ok) {
          throw new Error(`guides request failed: ${gres.status}`);
        }
        guides = (await gres.json()) as GuidesData;
      } catch (error) {
        console.error(
          "Unable to load guide data; prerendered content remains available.",
          error,
        );
        skipHydration = true;
      }
    }
    if (!skipHydration) {
      // The prerenderer stamps the production base URL on #root; reading it
      // keeps StructuredData's JSON-LD byte-identical across prerender and
      // hydration instead of recomputing it from window.location — the root
      // cause of React hydration error #418 and the TBT bloat it caused (#369).
      hydrateRoot(
        root,
        <StrictMode>
          <App
            index={index}
            details={details}
            leads={leads}
            guides={guides}
            baseUrl={root.dataset.baseUrl}
          />
        </StrictMode>,
      );
    }
    // WebMCP (#535): expose the catalog's real actions — search/filter,
    // offer lookup, detail navigation — to in-browser agents. The call
    // feature-detects document/navigator.modelContext and no-ops where the
    // draft API is absent; registration is cheap and runs on every page.
    registerWebMcpTools(index);
    // ui-sdk trial (#726): its snapshot/query/act tools drive the toolbar's
    // offer-search primitive. Loaded only where document.modelContext exists.
    if (hasDocumentModelContext()) {
      import("./lib/uiSdkAgent.ts")
        .then(({ registerUiSdkAgent }) => registerUiSdkAgent())
        .catch(() => {});
    }
  } catch (error) {
    console.error(
      "Unable to hydrate FreeTokens; prerendered content remains available.",
      error,
    );
  }
  // Traffic strip + consent banner mutate live DOM. Queue after hydrate so
  // React does not replace already-filled #ft-traffic nodes (#361).
  queueMicrotask(() => {
    scheduleAnalyticsInit();
  });
}

void boot();
