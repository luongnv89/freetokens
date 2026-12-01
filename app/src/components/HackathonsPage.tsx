import { useEffect, useState } from "react";
import type { OffersIndex } from "../lib/offers";
import { humanDate } from "../lib/offers";
import {
  FORMAT_LABELS,
  NOT_AN_OFFER_NOTE,
  REGION_LABELS,
  closingDate,
  deadlineBadge,
  filterHackathons,
  filtersFromSearch,
  hackathonsOf,
  placeOf,
  PRIZE_LINES_SHOWN,
  regionsIn,
  type FormatFilter,
  type Hackathon,
  type HackathonRegion,
} from "../lib/hackathons";
import { Breadcrumbs } from "./Breadcrumbs";
import { IconSprite } from "./OfferRow";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";
import { StructuredData } from "./StructuredData";
import { Button } from "./ui/button";

const FORMAT_CHIPS: { value: FormatFilter; label: string }[] = [
  { value: "", label: "All" },
  { value: "online", label: "Online" },
  { value: "in-person", label: "In-person" },
];

/**
 * One hackathon as a ledger row (#848): organizer and format in the eyebrow,
 * the event name linking out to its own page, the prize total and the first
 * quoted prize lines, the credits line when the page names one, the themes,
 * an "Event page" link out, and the deadline badge in the rail. Each block has
 * its own grid area (.hackathon-card), so credits and themes always stack.
 * No Save / Hide and no data-ft-offer-* hooks: an event never enters the free
 * offers' offer_click attribution.
 */
export function HackathonRow({
  hackathon: h,
  index,
  buildDay,
}: {
  hackathon: Hackathon;
  index: number;
  /** Build date (YYYY-MM-DD): the "today" the deadline badge counts from. */
  buildDay: string;
}) {
  const place = placeOf(h);
  const shownLines = h.prizes.lines.slice(0, PRIZE_LINES_SHOWN);
  const moreLines = h.prizes.lines.length - shownLines.length;
  const closes = closingDate(h);
  const deadlineStated = h.registration_deadline !== null;
  return (
    // `style` first, like OfferRow (React emits attributes in prop order).
    <li
      style={{ "--i": index } as React.CSSProperties}
      data-hackathon={h.slug}
      data-format={h.format}
      data-region={h.location?.region ?? ""}
    >
      <article className="card hackathon-card" id={`hackathon-${h.slug}`}>
        <p className="row-eyebrow">
          <span className="r-prov">{h.organizer}</span>
          <span className="badge badge-hackathon">
            <span>{FORMAT_LABELS[h.format]}</span>
          </span>
          {place ? <span className="hackathon-place">{place}</span> : null}
        </p>
        <h2 className="card-title">
          <a
            href={h.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${h.title} (event page, opens in a new tab)`}
          >
            {h.title}
          </a>
        </h2>
        <p className="r-amount hackathon-prize">
          <span className="hackathon-total">
            Prizes: {h.prizes.total === "unknown" ? "total not stated" : h.prizes.total}
          </span>
        </p>
        {shownLines.length > 0 ? (
          <ul className="hackathon-lines">
            {shownLines.map((line, i) => (
              <li key={`${i}-${line}`}>{line}</li>
            ))}
            {moreLines > 0 ? (
              <li className="hackathon-more">
                +{moreLines} more on the event page
              </li>
            ) : null}
          </ul>
        ) : null}
        {h.credits ? (
          <p className="row-meta hackathon-credits">
            <span>Credits: {h.credits}</span>
          </p>
        ) : null}
        <p className="row-meta row-quiet hackathon-themes">
          <span>{h.themes.join(" · ")}</span>
        </p>
        <p className="hackathon-cta">
          <a
            href={h.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Event page for ${h.title} (opens in a new tab)`}
          >
            Event page <span aria-hidden="true">&rarr;</span>
          </a>
        </p>
        <div className="row-rail">
          <span
            className="status hackathon-deadline"
            title={
              deadlineStated
                ? "Registration deadline"
                : "Registration deadline not stated on the event page; counting to the event's end date"
            }
          >
            <strong>{deadlineBadge(h, buildDay)}</strong>{" "}
            <time dateTime={closes}>{humanDate(closes)}</time>
            {deadlineStated ? null : (
              <>
                <span className="hackathon-deadline-sep" aria-hidden="true">
                  {" · "}
                </span>
                <span className="hackathon-deadline-note" aria-hidden="true">
                  reg. deadline not stated
                </span>
                <span className="sr-only">
                  {" (Registration deadline not stated on the event page; counting to the event's end date)"}
                </span>
              </>
            )}
          </span>
          <span className="r-vfd" title={`checked ${humanDate(h.verified_at)}`}>
            checked <time dateTime={h.verified_at}>{humanDate(h.verified_at)}</time>
          </span>
        </div>
      </article>
    </li>
  );
}

/**
 * Hackathons page (#848): upcoming AI / LLM-agent / developer-tools events
 * with prizes or API credits, kept apart from the free offers. Rendered from
 * offers.json's `hackathons` section (open events only, nearest closing day
 * first) with format chips and a region select that mirror ?format= and
 * ?region= in the URL. The prerender shows every event; the filters apply
 * after hydration only, so the server and client markup always match.
 */
export default function HackathonsPage({
  index,
  baseUrl,
}: {
  index: OffersIndex;
  baseUrl?: string;
}) {
  const hackathons = hackathonsOf(index);
  const buildDay = index.generated_at.slice(0, 10);
  const [format, setFormat] = useState<FormatFilter>("");
  const [region, setRegion] = useState<HackathonRegion | "">("");
  useEffect(() => {
    const initial = filtersFromSearch(window.location.search);
    setFormat(initial.format);
    // A region no open event is in has no option in the select; ignore it so
    // the visible filter and the applied filter never disagree.
    const known = regionsIn(hackathonsOf(index)) as string[];
    setRegion(known.includes(initial.region) ? initial.region : "");
  }, [index]);
  const sync = (nextFormat: FormatFilter, nextRegion: HackathonRegion | "") => {
    setFormat(nextFormat);
    setRegion(nextRegion);
    const url = new URL(window.location.href);
    if (nextFormat) url.searchParams.set("format", nextFormat);
    else url.searchParams.delete("format");
    if (nextRegion) url.searchParams.set("region", nextRegion);
    else url.searchParams.delete("region");
    window.history.replaceState(null, "", url);
  };
  const shown = filterHackathons(hackathons, format, region);
  const regions = regionsIn(hackathons);
  return (
    <>
      <IconSprite />
      <div className="wrap">
        <main>
          <SiteHeader current="hackathons" />
          <header className="masthead masthead-home">
            <Breadcrumbs page="hackathons" baseUrl={baseUrl} />
            <p className="kicker">hackathons &middot; events, not free offers</p>
            <h1>Upcoming hackathons</h1>
            <p className="tagline">
              Online and major in-person hackathons on AI, LLMs and agents, and
              developer tools, with prizes or API credits &mdash; each checked
              on the event&rsquo;s own page, nearest registration deadline
              first.
            </p>
            <p className="count" aria-live="polite">
              <strong>{shown.length}</strong>
              {shown.length === 1 ? " open hackathon" : " open hackathons"}
            </p>
          </header>

          <aside className="hackathon-note" role="note" aria-label="Hackathons are not free offers">
            <p>{NOT_AN_OFFER_NOTE}</p>
          </aside>

          {hackathons.length > 0 ? (
            <>
              <div className="hackathon-filters">
                <div className="chips" role="group" aria-label="Filter by format">
                  {FORMAT_CHIPS.map((chip) => (
                    <Button
                      key={chip.value || "all"}
                      type="button"
                      variant="unstyled"
                      className="chip"
                      data-format={chip.value}
                      aria-pressed={format === chip.value ? "true" : "false"}
                      onClick={() => sync(chip.value, region)}
                    >
                      <span>{chip.label}</span>
                    </Button>
                  ))}
                </div>
                {regions.length > 0 ? (
                  <div className="field hackathon-region">
                    <label className="tool-label" htmlFor="ft-hackathon-region">
                      Region (in-person events)
                    </label>
                    <select
                      id="ft-hackathon-region"
                      value={region}
                      onChange={(e) =>
                        sync(format, e.target.value as HackathonRegion | "")
                      }
                    >
                      <option value="">Any region</option>
                      {regions.map((r) => (
                        <option key={r} value={r}>
                          {REGION_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
              {shown.length > 0 ? (
                <ol className="grid" id="ft-hackathons-grid" role="list">
                  {shown.map((h, i) => (
                    <HackathonRow
                      key={h.slug}
                      hackathon={h}
                      index={i}
                      buildDay={buildDay}
                    />
                  ))}
                </ol>
              ) : (
                <section className="empty">
                  <h2>No hackathons match these filters</h2>
                  <p>
                    <Button
                      type="button"
                      variant="unstyled"
                      className="chip reset"
                      onClick={() => sync("", "")}
                    >
                      Show all hackathons
                    </Button>
                  </p>
                </section>
              )}
            </>
          ) : (
            <section className="empty">
              <h2>No open hackathons right now</h2>
              <p>
                New events are added twice a week, and each one disappears
                once its registration closes.
              </p>
              <p>
                <a href="./index.html">Browse the free offers</a> in the
                meantime.
              </p>
            </section>
          )}
        </main>
        <SiteFooter current="hackathons" />
      </div>
      <StructuredData page="hackathons" baseUrl={baseUrl} />
    </>
  );
}
