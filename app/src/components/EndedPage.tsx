import { humanDate } from "../lib/offers";
import { ENDED_TITLE, type GuidesData } from "../lib/guides";
import { Breadcrumbs } from "./Breadcrumbs";
import { GuideStyles } from "./GuideStyles";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";
import { StructuredData } from "./StructuredData";

/**
 * Ended-offers log (#1016): what expired in the last 60 days, newest first,
 * with the reason recorded in the offer file. Window, counts and reasons are
 * computed at build time (scripts/load-guides.mjs).
 */
export default function EndedPage({
  guides,
  baseUrl,
}: {
  guides: GuidesData;
  baseUrl?: string;
}) {
  const { rechecked, pulled_30d: pulled, offers } = guides.ended;
  return (
    <>
      <GuideStyles />
      <div className="wrap">
        <main>
          <SiteHeader current="ended" />
          <header className="masthead masthead-home">
            <Breadcrumbs page="ended" baseUrl={baseUrl} />
            <p className="kicker">free ai credits &middot; ended offers</p>
            <h1>{ENDED_TITLE}</h1>
            <p className="tagline">
              Every offer that ended in the last 60 days, newest first. When a
              provider published no end date, the date is the day we found the
              offer gone.
            </p>
            <p className="count">
              <strong>{rechecked}</strong> offers in the nightly re-check &middot;{" "}
              <strong>{pulled}</strong> pulled in the last 30 days
            </p>
          </header>

          <div className="guide">
            {offers.length > 0 ? (
              <ul className="guide-list" id="ft-ended-list" role="list">
                {offers.map((offer) => (
                  <li key={offer.slug} data-ended-offer={offer.slug}>
                    <p className="guide-name">
                      <a href={`offers/${offer.slug}.html`}>{offer.title}</a>
                    </p>
                    <p className="guide-muted">{offer.provider}</p>
                    <p className="guide-muted">
                      Ended{" "}
                      <time dateTime={offer.expiry_date}>
                        {humanDate(offer.expiry_date)}
                      </time>
                    </p>
                    <p className="guide-reason">Reason: {offer.reason}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No offer has ended in the last 60 days.</p>
            )}
            <p>
              Older ones are in the <a href="archive.html">archive</a>.
            </p>
          </div>
        </main>
        <SiteFooter current="ended" />
      </div>
      <StructuredData page="ended" baseUrl={baseUrl} />
    </>
  );
}
