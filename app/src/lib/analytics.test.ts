import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONSENT_GRANTED_EVENT,
  FILTER_DIMENSIONS,
  GA_SCRIPT_ID,
  GC_SCRIPT_ID,
  OFFER_CLICK_DEDUPE_MS,
  TRAFFIC_STRIP_ID,
  bindAnalyticsListeners,
  buildFilterUseParams,
  buildOfferClickParams,
  buildPageViewParams,
  buildSearchParams,
  buildSortUseParams,
  configureAnalytics,
  declineConsent,
  ftCounterUrl,
  ftFormatCount,
  ftIsoDate,
  ftStatNumber,
  getMeasurementId,
  getStatsSite,
  grantConsent,
  initAnalytics,
  initTrafficStrip,
  ftPageCounterUrl,
  isGaConfigured,
  isGoatCounterConfigured,
  isTrackingActive,
  isTrackingConfigured,
  loadGa,
  rejectConsent,
  resetAnalyticsForTests,
  resolveMeasurementId,
  resolveStatsSite,
  scheduleAnalyticsInit,
  subscribeConsentBanner,
  trackFilterUse,
  trackGoatCounterEvent,
  trackOfferClick,
  SEARCH_DEBOUNCE_MS,
  trackSearch,
  trackSortUse,
} from "./analytics";
import { GA_CONSENT_KEY, writeGaConsent } from "./personalState";

const MID = "G-ABCDEF12345";
const SITE = "https://luongnv89.goatcounter.com";

function installGtag() {
  const gtag = vi.fn();
  Object.defineProperty(window, "gtag", {
    value: gtag,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(window, "dataLayer", {
    value: [],
    configurable: true,
    writable: true,
  });
  return gtag;
}

function mountTrafficStrip(): HTMLElement {
  document.body.innerHTML = `
    <p class="stat-strip" id="${TRAFFIC_STRIP_ID}" role="status" hidden>
      <span class="ft-stat ft-traffic-total">
        <strong id="ft-traffic-total">&mdash;</strong>
        <span class="ft-stat-label">visits</span>
      </span>
      <span class="ft-stat ft-traffic-period" hidden>
        <strong id="ft-traffic-period">&mdash;</strong>
        <span class="ft-stat-label">90 days</span>
      </span>
    </p>`;
  return document.getElementById(TRAFFIC_STRIP_ID)!;
}

/**
 * The strip as SiteHeader actually ships it: total and this page, with no
 * today count (#847) and no 90-day span. mountTrafficStrip keeps the period
 * element so the conditional fetch has a case that exercises both branches.
 */
function mountHeaderStrip(): HTMLElement {
  document.body.innerHTML = `
    <p class="stat-strip" id="${TRAFFIC_STRIP_ID}" role="status" hidden>
      <span class="ft-stat ft-traffic-total">
        <strong id="ft-traffic-total">&mdash;</strong>
        <span class="ft-stat-label">visits</span>
      </span>
      <span class="ft-stat ft-traffic-page" hidden>
        <strong id="ft-traffic-page">&mdash;</strong>
        <span class="ft-stat-label">this page</span>
      </span>
    </p>`;
  return document.getElementById(TRAFFIC_STRIP_ID)!;
}

function counterOk(count: string): Response {
  return { ok: true, json: async () => ({ count }) } as Response;
}

function mountOfferLink(attrs?: {
  id?: string;
  provider?: string;
  category?: string;
  outbound?: boolean;
}): HTMLAnchorElement {
  const a = document.createElement("a");
  a.href = "#";
  a.setAttribute("data-ft-offer-id", attrs?.id ?? "copilot");
  a.setAttribute("data-ft-provider", attrs?.provider ?? "GitHub");
  a.setAttribute("data-ft-offer-category", attrs?.category ?? "coding");
  if (attrs?.outbound) a.setAttribute("data-ft-outbound", "true");
  a.textContent = "Copilot";
  document.body.appendChild(a);
  return a;
}

function installGoatCounter() {
  const gc = { count: vi.fn() };
  Object.defineProperty(window, "goatcounter", {
    value: gc,
    configurable: true,
    writable: true,
  });
  return gc;
}

function eventCalls(gtag: ReturnType<typeof vi.fn>, name: string) {
  return gtag.mock.calls.filter((c) => c[0] === "event" && c[1] === name);
}

function installLocalStorage() {
  const store: Record<string, string> = {};
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => (key in store ? store[key] : null),
      setItem: (key: string, value: string) => {
        store[key] = String(value);
      },
      removeItem: (key: string) => {
        delete store[key];
      },
      clear: () => {
        for (const key of Object.keys(store)) delete store[key];
      },
      key: (i: number) => Object.keys(store)[i] ?? null,
      get length() {
        return Object.keys(store).length;
      },
    },
  });
}

beforeEach(() => {
  installLocalStorage();
  resetAnalyticsForTests();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("network blocked"))),
  );
});

afterEach(() => {
  resetAnalyticsForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("env resolution (Python-parity)", () => {
  it("accepts a well-formed measurement id and rejects empty or malformed", () => {
    expect(resolveMeasurementId(MID)).toBe(MID);
    expect(resolveMeasurementId("")).toBe("");
    expect(resolveMeasurementId("   ")).toBe("");
    expect(resolveMeasurementId("UA-123")).toBe("");
    expect(resolveMeasurementId("g-abcdef12345")).toBe("");
  });

  it("normalizes a GoatCounter origin and rejects non-https or paths", () => {
    expect(resolveStatsSite(`${SITE}/`)).toBe(SITE);
    expect(resolveStatsSite("http://luongnv89.goatcounter.com")).toBe("");
    expect(resolveStatsSite(`${SITE}/count`)).toBe("");
    expect(resolveStatsSite("not-a-url")).toBe("");
  });

  it("treats unset build defines as fully disabled", () => {
    expect(getMeasurementId()).toBe("");
    expect(getStatsSite()).toBe("");
    expect(isGaConfigured()).toBe(false);
    expect(isGoatCounterConfigured()).toBe(false);
    expect(isTrackingConfigured()).toBe(false);
  });
});

describe("grant-only gtag loader", () => {
  it("does not inject gtag.js until an explicit load/grant", () => {
    configureAnalytics({ measurementId: MID });
    installGtag();
    expect(document.getElementById(GA_SCRIPT_ID)).toBeNull();
    expect(isTrackingActive()).toBe(false);
    loadGa();
    const script = document.getElementById(GA_SCRIPT_ID) as HTMLScriptElement;
    expect(script).not.toBeNull();
    expect(script.src).toContain("www.googletagmanager.com/gtag/js?id=");
    expect(script.src).toContain(encodeURIComponent(MID));
    expect(script.async).toBe(true);
  });

  it("grantConsent loads gtag.js, anonymizes IP, and sends page_view without the query string", () => {
    configureAnalytics({ measurementId: MID });
    const gtag = installGtag();
    grantConsent();
    expect(document.getElementById(GA_SCRIPT_ID)).not.toBeNull();
    expect(gtag).toHaveBeenCalledWith("consent", "update", {
      analytics_storage: "granted",
    });
    expect(gtag).toHaveBeenCalledWith("config", MID, {
      anonymize_ip: true,
      send_page_view: false,
    });
    const pageView = eventCalls(gtag, "page_view")[0];
    expect(pageView[2]).toEqual(buildPageViewParams());
    const loc = (pageView[2] as { page_location: string }).page_location;
    expect(loc).not.toContain("?");
    expect(Object.keys(pageView[2] as object).sort()).toEqual([
      "page_location",
      "page_path",
    ]);
  });

  it("does not load gtag.js when the measurement id is unset", () => {
    configureAnalytics({ measurementId: "" });
    grantConsent();
    expect(document.getElementById(GA_SCRIPT_ID)).toBeNull();
    expect(isTrackingActive()).toBe(true);
  });

  it("loads GoatCounter count.js only on grant", () => {
    configureAnalytics({ statsSite: SITE });
    expect(document.getElementById(GC_SCRIPT_ID)).toBeNull();
    grantConsent();
    const script = document.getElementById(GC_SCRIPT_ID) as HTMLScriptElement;
    expect(script.src).toContain("gc.zgo.at/count.js");
    expect(script.getAttribute("data-goatcounter")).toBe(`${SITE}/count`);
  });

  it("dispatches ft-consent-granted on grant for companions", () => {
    configureAnalytics({ measurementId: MID });
    installGtag();
    const heard = vi.fn();
    window.addEventListener(CONSENT_GRANTED_EVENT, heard);
    grantConsent();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("consent decisions", () => {
  it("declining prevents all tracking calls and never loads gtag.js", () => {
    configureAnalytics({ measurementId: MID });
    const gtag = installGtag();
    rejectConsent();
    expect(window.localStorage.getItem(GA_CONSENT_KEY)).toBe("denied");
    expect(document.getElementById(GA_SCRIPT_ID)).toBeNull();
    expect(isTrackingActive()).toBe(false);
    trackOfferClick({ offer_id: "x", provider: "P", category: "coding" });
    trackFilterUse({ category: "coding" });
    trackSearch(4);
    trackSortUse("newest");
    expect(eventCalls(gtag, "offer_click")).toHaveLength(0);
    expect(eventCalls(gtag, "page_view")).toHaveLength(0);
    expect(eventCalls(gtag, "search")).toHaveLength(0);
    expect(eventCalls(gtag, "filter_use")).toHaveLength(0);
    expect(eventCalls(gtag, "sort_use")).toHaveLength(0);
  });

  it("after a grant, decline stops further events", () => {
    configureAnalytics({ measurementId: MID });
    const gtag = installGtag();
    grantConsent();
    gtag.mockClear();
    declineConsent();
    trackSearch(3);
    expect(eventCalls(gtag, "search")).toHaveLength(0);
    expect(eventCalls(gtag, "page_view")).toHaveLength(0);
  });

  it("honours a live-site ft_ga_consent=granted on first visit after cutover", () => {
    configureAnalytics({ measurementId: MID, statsSite: SITE });
    const gtag = installGtag();
    writeGaConsent("granted");
    const shown = vi.fn();
    const unsub = subscribeConsentBanner(shown);
    initAnalytics();
    expect(isTrackingActive()).toBe(true);
    expect(document.getElementById(GA_SCRIPT_ID)).not.toBeNull();
    expect(document.getElementById(GC_SCRIPT_ID)).not.toBeNull();
    expect(eventCalls(gtag, "page_view")).toHaveLength(1);
    expect(shown).not.toHaveBeenCalled();
    unsub();
  });

  it("honours ft_ga_consent=denied without loading trackers or showing the banner", () => {
    configureAnalytics({ measurementId: MID, statsSite: SITE });
    installGtag();
    writeGaConsent("denied");
    const shown = vi.fn();
    subscribeConsentBanner(shown);
    initAnalytics();
    expect(isTrackingActive()).toBe(false);
    expect(document.getElementById(GA_SCRIPT_ID)).toBeNull();
    expect(document.getElementById(GC_SCRIPT_ID)).toBeNull();
    expect(shown).not.toHaveBeenCalled();
  });

  it("shows the banner for every first visitor when tracking is configured", () => {
    configureAnalytics({ measurementId: MID });
    const shown = vi.fn();
    subscribeConsentBanner(shown);
    initAnalytics();
    expect(shown).toHaveBeenCalledWith(true);
    expect(document.getElementById(GA_SCRIPT_ID)).toBeNull();
  });

  it("replays a visible banner to subscribers that mount after init", () => {
    configureAnalytics({ measurementId: MID });
    initAnalytics();
    const shown = vi.fn();
    subscribeConsentBanner(shown);
    expect(shown).toHaveBeenCalledWith(true);
  });

  it("schedules init via requestIdleCallback with a 2000ms timeout", () => {
    configureAnalytics({ measurementId: MID });
    const ric = vi.fn();
    vi.stubGlobal("requestIdleCallback", ric);
    scheduleAnalyticsInit();
    expect(ric).toHaveBeenCalledTimes(1);
    expect(ric.mock.calls[0][1]).toEqual({ timeout: 2000 });
    expect(document.getElementById(GA_SCRIPT_ID)).toBeNull();
  });

  it("pairs requestIdleCallback with setTimeout so init still runs when idle never fires", () => {
    configureAnalytics({ measurementId: MID });
    vi.useFakeTimers();
    const ric = vi.fn();
    vi.stubGlobal("requestIdleCallback", ric);
    const shown = vi.fn();
    subscribeConsentBanner(shown);
    scheduleAnalyticsInit();
    expect(ric).toHaveBeenCalledTimes(1);
    expect(shown).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(shown).toHaveBeenCalledTimes(1);
    expect(shown).toHaveBeenCalledWith(true);
  });

  it("does not double-init when both idle and timeout fire", () => {
    configureAnalytics({ measurementId: MID });
    vi.useFakeTimers();
    const ric = vi.fn();
    vi.stubGlobal("requestIdleCallback", ric);
    const shown = vi.fn();
    subscribeConsentBanner(shown);
    scheduleAnalyticsInit();
    vi.advanceTimersByTime(1);
    expect(shown).toHaveBeenCalledTimes(1);
    const idleCb = ric.mock.calls[0][0] as () => void;
    idleCb();
    expect(shown).toHaveBeenCalledTimes(1);
    initAnalytics();
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it("falls back to setTimeout when requestIdleCallback is missing", () => {
    configureAnalytics({ measurementId: MID });
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
    const shown = vi.fn();
    subscribeConsentBanner(shown);
    scheduleAnalyticsInit();
    expect(shown).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(shown).toHaveBeenCalledWith(true);
  });
});

describe("five events with correct properties", () => {
  function grantedGtag() {
    configureAnalytics({ measurementId: MID });
    const gtag = installGtag();
    grantConsent();
    gtag.mockClear();
    return gtag;
  }

  it("page_view carries page_path and page_location = origin+pathname", () => {
    const params = buildPageViewParams({
      origin: "https://example.test",
      pathname: "/freetokens/index.html",
    });
    expect(params).toEqual({
      page_path: "/freetokens/index.html",
      page_location: "https://example.test/freetokens/index.html",
    });
  });

  it("offer_click carries offer_id, provider, category only", () => {
    const params = buildOfferClickParams({
      offer_id: "copilot",
      provider: "GitHub",
      category: "coding",
    });
    expect(params).toEqual({
      offer_id: "copilot",
      provider: "GitHub",
      category: "coding",
    });
    expect(Object.keys(params).sort()).toEqual([
      "category",
      "offer_id",
      "provider",
    ]);
    const gtag = grantedGtag();
    trackOfferClick(params);
    expect(eventCalls(gtag, "offer_click")[0][2]).toEqual(params);
  });

  it("filter_use reports closed enums, defaulting empty dimensions to all", () => {
    const params = buildFilterUseParams({ category: "image" });
    expect(FILTER_DIMENSIONS).toEqual(["category", "verification", "signup"]);
    expect(params).toEqual({
      category: "image",
      verification: "all",
      signup: "all",
    });
    const gtag = grantedGtag();
    trackFilterUse({ category: "image" });
    expect(eventCalls(gtag, "filter_use")[0][2]).toEqual(params);
  });

  it("search carries query_length ONLY — never a raw query", () => {
    const params = buildSearchParams(11);
    expect(params).toEqual({ query_length: 11 });
    expect(Object.keys(params)).toEqual(["query_length"]);
    expect(JSON.stringify(params)).not.toMatch(/q=|query[^_]|search_term/i);
    const gtag = grantedGtag();
    trackSearch(11);
    const payload = eventCalls(gtag, "search")[0][2] as Record<string, unknown>;
    expect(payload).toEqual({ query_length: 11 });
    expect(Object.keys(payload)).toEqual(["query_length"]);
    expect(JSON.stringify(payload)).not.toMatch(/q=|query[^_]|search_term/i);
  });

  it("search of length 0 is not sent", () => {
    const gtag = grantedGtag();
    trackSearch(0);
    expect(eventCalls(gtag, "search")).toHaveLength(0);
  });

  it("sort_use reports sort_option, mapping empty to default", () => {
    expect(buildSortUseParams("")).toEqual({ sort_option: "default" });
    expect(buildSortUseParams("expiring")).toEqual({ sort_option: "expiring" });
    const gtag = grantedGtag();
    trackSortUse("newest");
    expect(eventCalls(gtag, "sort_use")[0][2]).toEqual({
      sort_option: "newest",
    });
  });
});

describe("offer_click delegation", () => {
  it("fires exactly once on a rapid double-click of the same offer", () => {
    configureAnalytics({ measurementId: MID });
    const gtag = installGtag();
    grantConsent();
    gtag.mockClear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-25T12:00:00Z"));
    const link = mountOfferLink();
    bindAnalyticsListeners();
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(eventCalls(gtag, "offer_click")).toHaveLength(1);
    expect(eventCalls(gtag, "offer_click")[0][2]).toEqual({
      offer_id: "copilot",
      provider: "GitHub",
      category: "coding",
    });
  });

  it("fires again after OFFER_CLICK_DEDUPE_MS", () => {
    configureAnalytics({ measurementId: MID });
    const gtag = installGtag();
    grantConsent();
    gtag.mockClear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-25T12:00:00Z"));
    const link = mountOfferLink();
    bindAnalyticsListeners();
    link.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    vi.setSystemTime(
      new Date("2026-08-25T12:00:00Z").getTime() + OFFER_CLICK_DEDUPE_MS + 1,
    );
    link.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(eventCalls(gtag, "offer_click")).toHaveLength(2);
  });

  it("never calls preventDefault so navigation always completes", () => {
    configureAnalytics({ measurementId: MID });
    const gtag = installGtag();
    grantConsent();
    gtag.mockClear();
    const link = mountOfferLink();
    bindAnalyticsListeners();
    const prevent = vi.spyOn(Event.prototype, "preventDefault");
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(prevent).not.toHaveBeenCalled();
    expect(eventCalls(gtag, "offer_click")).toHaveLength(1);
  });

  it("swallows a throwing tracker so navigation still completes when GA4 is blocked", () => {
    configureAnalytics({ measurementId: MID });
    const gtag = installGtag();
    grantConsent();
    gtag.mockImplementation(() => {
      throw new Error("gtag blocked");
    });
    const link = mountOfferLink();
    bindAnalyticsListeners();
    const prevent = vi.spyOn(Event.prototype, "preventDefault");
    expect(() =>
      link.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      ),
    ).not.toThrow();
    expect(prevent).not.toHaveBeenCalled();
  });
});

describe("GoatCounter exclusive-end window (#102)", () => {
  const now = new Date(2026, 7, 25, 15, 0, 0);

  it("today = ftCounterUrl(1) ends tomorrow and is not a zero-length range", () => {
    const url = ftCounterUrl(1, SITE, now);
    const start = new URL(url).searchParams.get("start");
    const end = new URL(url).searchParams.get("end");
    expect(start).toBe("2026-08-25");
    expect(end).toBe("2026-08-26");
    expect(start).not.toBe(end);
    expect(
      (Date.parse(`${end}T00:00:00`) - Date.parse(`${start}T00:00:00`)) /
        86_400_000,
    ).toBe(1);
  });

  it("90-day window shares that exclusive end and spans 90 days including today", () => {
    const url = ftCounterUrl(90, SITE, now);
    const start = new URL(url).searchParams.get("start");
    const end = new URL(url).searchParams.get("end");
    expect(end).toBe(ftIsoDate(new Date(now.getTime() + 86_400_000)));
    expect(start).toBe(ftIsoDate(new Date(now.getTime() - 89 * 86_400_000)));
    expect(start).not.toBe(end);
    expect(
      (Date.parse(`${end}T00:00:00`) - Date.parse(`${start}T00:00:00`)) /
        86_400_000,
    ).toBe(90);
  });

  it("never emits ftCounterUrl(0) as a collapsed start===end window", () => {
    const url = ftCounterUrl(0, SITE, now);
    const start = new URL(url).searchParams.get("start");
    const end = new URL(url).searchParams.get("end");
    expect(start).not.toBe(end);
    expect(url).toBe(ftCounterUrl(1, SITE, now));
  });

  it("sends no cache-buster query param to the counter route", () => {
    const today = ftCounterUrl(1, SITE, now);
    const period = ftCounterUrl(90, SITE, now);
    const total = ftCounterUrl(null, SITE, now);
    for (const url of [today, period]) {
      expect(url).toContain("/counter/TOTAL.json?start=");
      expect(url).toContain("&end=");
      const params = [...new URL(url).searchParams.keys()].sort();
      expect(params).toEqual(["end", "start"]);
      expect(url).not.toMatch(/[?&](_cb|_=|cb|nocache|cacheBust|t)=/i);
    }
    expect(total).toBe(`${SITE}/counter/TOTAL.json`);
    expect([...new URL(total).searchParams.keys()]).toEqual([]);
    expect(total).not.toMatch(/[?&](_cb|_=|cb|nocache|cacheBust|t)=/i);
  });

  it("omits start/end for the all-time total (null or omitted days)", () => {
    expect(ftCounterUrl(null, SITE, now)).toBe(`${SITE}/counter/TOTAL.json`);
    expect(ftCounterUrl(undefined, SITE, now)).toBe(
      `${SITE}/counter/TOTAL.json`,
    );
    expect(ftCounterUrl(undefined, SITE, now)).not.toContain("?");
  });

  it("only trusts digits-derived non-negative counts", () => {
    expect(ftStatNumber({ count: "1,234" })).toBe(1234);
    expect(ftStatNumber({ count: "8" })).toBe(8);
    expect(ftStatNumber({ count: 8 })).toBeNull();
    expect(ftStatNumber({ count: "abc" })).toBeNull();
    expect(ftStatNumber({})).toBeNull();
    expect(ftFormatCount(12345)).toBe("12,345");
  });
});

describe("traffic strip silent hide", () => {
  it("stays hidden when fetch rejects (ad blocker / offline)", async () => {
    configureAnalytics({ statsSite: SITE });
    const box = mountTrafficStrip();
    vi.mocked(fetch).mockRejectedValue(new Error("blocked"));
    await initTrafficStrip(SITE);
    expect(box.hidden).toBe(true);
    expect(box.querySelector("#ft-traffic-total")?.textContent).toBe("—");
    // The masthead rail reserves the strip's box; marking it off collapses
    // that reservation so a blocked visitor sees no empty slot (#279).
    expect(box.dataset.traffic).toBe("off");
  });

  it("stays hidden when the counter route returns a non-OK status", async () => {
    configureAnalytics({ statsSite: SITE });
    const box = mountTrafficStrip();
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      json: async () => ({ count: "8" }),
    } as Response);
    await initTrafficStrip(SITE);
    expect(box.hidden).toBe(true);
    expect(box.dataset.traffic).toBe("off");
  });

  it("stays hidden when GoatCounter is unconfigured", async () => {
    configureAnalytics({ statsSite: "" });
    const box = mountTrafficStrip();
    await initTrafficStrip("");
    expect(box.hidden).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("stays hidden when the all-time payload is missing JSON count", async () => {
    configureAnalytics({ statsSite: SITE });
    const box = mountTrafficStrip();
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    } as Response);
    await initTrafficStrip(SITE);
    expect(box.hidden).toBe(true);
    expect(box.querySelector("#ft-traffic-total")?.textContent).toBe("—");
    expect(box.dataset.traffic).toBe("off");
  });

  it("reveals a zero all-time total and keeps the strip visible", async () => {
    configureAnalytics({ statsSite: SITE });
    const box = mountTrafficStrip();
    vi.mocked(fetch)
      .mockResolvedValueOnce(counterOk("0"))
      .mockResolvedValueOnce(counterOk("0"));
    await initTrafficStrip(SITE);
    expect(box.hidden).toBe(false);
    expect(box.querySelector("#ft-traffic-total")?.textContent).toBe("0");
  });

  it("reveals the all-time total even when the 90-day fetch fails", async () => {
    configureAnalytics({ statsSite: SITE });
    const box = mountTrafficStrip();
    vi.mocked(fetch)
      .mockResolvedValueOnce(counterOk("9,001"))
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ count: "321" }),
      } as Response);
    await initTrafficStrip(SITE);
    expect(box.hidden).toBe(false);
    expect(box.querySelector("#ft-traffic-total")?.textContent).toBe("9,001");
    expect(
      (box.querySelector(".ft-traffic-period") as HTMLElement).hidden,
    ).toBe(true);
    // A window that never answers collapses its reserved box; the strip
    // itself stays on because the all-time total did arrive (#279).
    expect(box.dataset.traffic).toBeUndefined();
    expect(
      (box.querySelector(".ft-traffic-period") as HTMLElement).dataset.traffic,
    ).toBe("off");
  });

  it("reveals all-time plus the 90-day window when every fetch succeeds", async () => {
    configureAnalytics({ statsSite: SITE });
    const box = mountTrafficStrip();
    vi.mocked(fetch)
      .mockResolvedValueOnce(counterOk("12,345"))
      .mockResolvedValueOnce(counterOk("321"));
    await initTrafficStrip(SITE);
    expect(box.hidden).toBe(false);
    expect(box.querySelector("#ft-traffic-total")?.textContent).toBe("12,345");
    expect(box.querySelector("#ft-traffic-period")?.textContent).toBe("321");
    expect(
      (box.querySelector(".ft-traffic-period") as HTMLElement).hidden,
    ).toBe(false);
    expect(box.dataset.traffic).toBeUndefined();
    const urls = vi.mocked(fetch).mock.calls.map((c) => String(c[0]));
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBe(`${SITE}/counter/TOTAL.json`);
    expect([...new URL(urls[0]).searchParams.keys()]).toEqual([]);
    expect(urls.some((u) => u.includes("ftCounterUrl(0)"))).toBe(false);
    for (const url of urls.slice(1)) {
      const start = new URL(url).searchParams.get("start");
      const end = new URL(url).searchParams.get("end");
      expect(start).not.toBe(end);
      expect([...new URL(url).searchParams.keys()].sort()).toEqual([
        "end",
        "start",
      ]);
    }
  });
});

describe("bindToolbarListeners leaves search/sort/chips to React", () => {
  it("does not emit search, sort_use, or filter_use from toolbar controls", () => {
    configureAnalytics({ measurementId: MID });
    const gtag = installGtag();
    grantConsent();
    gtag.mockClear();
    vi.useFakeTimers();
    document.body.innerHTML = `
      <input id="ft-search" />
      <select id="ft-sort">
        <option value=""></option>
        <option value="newest">newest</option>
      </select>
      <button type="button" data-ft-category="coding">coding</button>
    `;
    bindAnalyticsListeners();
    const input = document.getElementById("ft-search") as HTMLInputElement;
    input.value = "secret-query-xyz";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS + 50);
    expect(eventCalls(gtag, "search")).toHaveLength(0);

    const sort = document.getElementById("ft-sort") as HTMLSelectElement;
    sort.value = "newest";
    sort.dispatchEvent(new Event("change", { bubbles: true }));
    expect(eventCalls(gtag, "sort_use")).toHaveLength(0);

    const chip = document.querySelector(
      "[data-ft-category]",
    ) as HTMLButtonElement;
    chip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(eventCalls(gtag, "filter_use")).toHaveLength(0);
  });
});

describe("GoatCounter outbound claim-click events (#101)", () => {
  it("fires one consent-gated event per outbound claim click with the offer id as path", () => {
    configureAnalytics({ measurementId: MID, statsSite: SITE });
    const gtag = installGtag();
    const gc = installGoatCounter();
    grantConsent();
    gtag.mockClear();
    const link = mountOfferLink({ id: "copilot", outbound: true });
    bindAnalyticsListeners();
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(gc.count).toHaveBeenCalledTimes(1);
    expect(gc.count).toHaveBeenCalledWith({
      path: "offer_click:copilot",
      event: true,
    });
  });

  it("never fires for internal offer links without data-ft-outbound", () => {
    configureAnalytics({ measurementId: MID, statsSite: SITE });
    installGtag();
    const gc = installGoatCounter();
    grantConsent();
    const link = mountOfferLink({ id: "copilot" });
    bindAnalyticsListeners();
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(gc.count).not.toHaveBeenCalled();
  });

  it("stays silent before a grant even when count.js is present", () => {
    configureAnalytics({ measurementId: MID, statsSite: SITE });
    installGtag();
    const gc = installGoatCounter();
    declineConsent();
    const link = mountOfferLink({ id: "copilot", outbound: true });
    bindAnalyticsListeners();
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(gc.count).not.toHaveBeenCalled();
  });

  it("stays silent when GoatCounter is unconfigured even with a stale count.js", () => {
    configureAnalytics({ measurementId: MID });
    installGtag();
    installGoatCounter();
    grantConsent();
    trackGoatCounterEvent("offer_click:copilot");
  });

  it("swallows a throwing goatcounter.count so navigation still completes", () => {
    configureAnalytics({ measurementId: MID, statsSite: SITE });
    installGtag();
    const gc = installGoatCounter();
    gc.count.mockImplementation(() => {
      throw new Error("goatcounter blocked");
    });
    grantConsent();
    const link = mountOfferLink({ id: "copilot", outbound: true });
    bindAnalyticsListeners();
    const prevent = vi.spyOn(Event.prototype, "preventDefault");
    expect(() =>
      link.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      ),
    ).not.toThrow();
    expect(prevent).not.toHaveBeenCalled();
  });

  it("dedupes rapid clicks of the same offer into one GoatCounter event", () => {
    configureAnalytics({ measurementId: MID, statsSite: SITE });
    installGtag();
    const gc = installGoatCounter();
    grantConsent();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-25T12:00:00Z"));
    const link = mountOfferLink({ id: "copilot", outbound: true });
    bindAnalyticsListeners();
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(gc.count).toHaveBeenCalledTimes(1);
  });
});

describe("per-page traffic (#285 follow-up)", () => {
  it("builds the page counter URL from the pathname GoatCounter recorded", () => {
    // count.js reports location.pathname verbatim, so anything normalized
    // here would query a counter no visit was ever recorded against.
    expect(ftPageCounterUrl("/about.html", SITE)).toBe(
      `${SITE}/counter/%2Fabout.html.json`,
    );
    expect(ftPageCounterUrl("/", SITE)).toBe(`${SITE}/counter/%2F.json`);
    // Byte-identical to the route per-offer views have always used.
    expect(ftPageCounterUrl("/offers/example-offer.html", SITE)).toBe(
      `${SITE}/counter/%2Foffers%2Fexample-offer.html.json`,
    );
  });

  it("fills the this-page count alongside the site total", async () => {
    configureAnalytics({ statsSite: SITE });
    const box = mountHeaderStrip();
    const seen: string[] = [];
    vi.mocked(fetch).mockImplementation((url) => {
      const href = String(url);
      seen.push(href);
      if (href.includes("%2F")) return Promise.resolve(counterOk("512"));
      return Promise.resolve(counterOk("12480"));
    });
    await initTrafficStrip(SITE);
    expect(box.hidden).toBe(false);
    expect(box.querySelector("#ft-traffic-total")?.textContent).toBe("12,480");
    expect(box.querySelector("#ft-traffic-page")?.textContent).toBe("512");
    expect((box.querySelector(".ft-traffic-page") as HTMLElement).hidden).toBe(
      false,
    );
  });

  it("fetches a window only when its element is mounted", async () => {
    configureAnalytics({ statsSite: SITE });
    mountHeaderStrip();
    const seen: string[] = [];
    vi.mocked(fetch).mockImplementation((url) => {
      seen.push(String(url));
      return Promise.resolve(counterOk("1"));
    });
    await initTrafficStrip(SITE);
    // The header strip has no 90-day span and no today count, so neither
    // windowed request is made: only the site total and this page (#847).
    expect(seen.some((u) => u.includes("%2F"))).toBe(true);
    expect(seen.filter((u) => u.includes("start=")).length).toBe(0);
    expect(seen.length).toBe(2);
  });

  it("never requests the 1-day today window, even if a stale today span is mounted (#847)", async () => {
    configureAnalytics({ statsSite: SITE });
    const box = mountHeaderStrip();
    box.insertAdjacentHTML(
      "beforeend",
      `<span class="ft-stat ft-traffic-today" hidden>
        <strong id="ft-traffic-today">&mdash;</strong>
        <span class="ft-stat-label">today</span>
      </span>`,
    );
    const seen: string[] = [];
    vi.mocked(fetch).mockImplementation((url) => {
      seen.push(String(url));
      return Promise.resolve(counterOk("5"));
    });
    await initTrafficStrip(SITE);
    const oneDay = seen.filter((u) => {
      const params = new URL(u).searchParams;
      const start = params.get("start");
      const end = params.get("end");
      if (!start || !end) return false;
      const days =
        (Date.parse(`${end}T00:00:00`) - Date.parse(`${start}T00:00:00`)) /
        86_400_000;
      return days === 1;
    });
    expect(oneDay).toEqual([]);
    expect(seen).not.toContain(ftCounterUrl(1, SITE));
    expect(box.hidden).toBe(false);
    expect(box.querySelector("#ft-traffic-today")?.textContent).toBe("—");
    expect((box.querySelector(".ft-traffic-today") as HTMLElement).hidden).toBe(
      true,
    );
  });

  it("collapses only the this-page window when its counter has no data", async () => {
    configureAnalytics({ statsSite: SITE });
    const box = mountHeaderStrip();
    vi.mocked(fetch).mockImplementation((url) => {
      if (String(url).includes("%2F")) {
        return Promise.resolve({
          ok: false,
          json: async () => ({}),
        } as Response);
      }
      return Promise.resolve(counterOk("7"));
    });
    await initTrafficStrip(SITE);
    // The strip still reveals; a page nobody has visited yet must not take
    // the site total down with it.
    expect(box.hidden).toBe(false);
    expect(box.querySelector("#ft-traffic-total")?.textContent).toBe("7");
    expect(
      (box.querySelector(".ft-traffic-page") as HTMLElement).dataset.traffic,
    ).toBe("off");
  });
});
