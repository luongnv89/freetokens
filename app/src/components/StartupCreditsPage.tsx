import { humanDate } from "../lib/offers";
import {
  LAYER_LABELS,
  startupTitle,
  usdLabel,
  type GuidesData,
  type StackOffer,
} from "../lib/guides";
import { Breadcrumbs } from "./Breadcrumbs";
import { GuideStyles } from "./GuideStyles";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";
import { StructuredData } from "./StructuredData";

/** One program: provider, verbatim amount, who can apply, end date. */
function StackRow({ offer }: { offer: StackOffer }) {
  return (
    <li data-stack-offer={offer.slug}>
      <p className="guide-name">
        <a href={`offers/${offer.slug}.html`}>{offer.title}</a>
      </p>
      <p className="guide-muted">{offer.provider}</p>
      <p>{offer.amount}</p>
      <p className="guide-muted">
        Who can apply: {offer.eligibility ?? "see the offer page"}
      </p>
      {offer.expiry_date ? (
        <p className="guide-muted">
          Ends{" "}
          <time dateTime={offer.expiry_date}>
            {humanDate(offer.expiry_date)}
          </time>
        </p>
      ) : null}
      {offer.paused ? (
        <p className="guide-muted">
          Not taking new applications right now; not in the total.
        </p>
      ) : null}
      {offer.ambassador ? (
        <p className="guide-muted">
          Ambassador program: needs an application, selection and content or
          community work; not in the total.
        </p>
      ) : null}
      {offer.gated && !offer.ambassador ? (
        <p className="guide-muted">
          {offer.open_usd !== null && offer.usd !== null
            ? `Up to ${usdLabel(offer.open_usd)} self-funded, ${usdLabel(offer.usd)} via a provider.`
            : "Terms mention an investor, accelerator or partner."}
        </p>
      ) : null}
    </li>
  );
}

/**
 * Startup credit stack (#1016): live startup programs grouped into the layers
 * of an AI product. The total is the sum of the US dollar amounts the offers
 * themselves state, computed at build time.
 */
export default function StartupCreditsPage({
  guides,
  baseUrl,
}: {
  guides: GuidesData;
  baseUrl?: string;
}) {
  const { total_usd: total, counted, programs, layers } = guides.startup;
  const title = startupTitle(guides);
  return (
    <>
      <GuideStyles />
      <div className="wrap">
        <main>
          <SiteHeader current="startup-credits" />
          <header className="masthead masthead-home">
            <Breadcrumbs page="startup-credits" baseUrl={baseUrl} />
            <p className="kicker">free ai credits &middot; startup guide</p>
            <h1>{title}</h1>
            <p className="tagline">
              Live startup programs, grouped by the part of the product they
              pay for. Amounts are quoted from each offer.
            </p>
            <p className="count">
              <strong>{programs}</strong>
              {programs === 1 ? " live program" : " live programs"}
            </p>
          </header>

          <div className="guide">
            {total > 0 ? (
              <section aria-labelledby="stack-total">
                <h2 id="stack-total">What the total means</h2>
                <p>
                  {usdLabel(total)} listed across {counted}{" "}
                  {counted === 1 ? "program" : "programs"}; no single startup
                  can get all of it. The sum takes the largest US dollar credit
                  amount each program states. The programs have different
                  rules, some exclude each other, and each provider decides who
                  gets what. Matched credit and credit unlocked only by paying are
                  left out where the terms say so,
                  programs that state no US dollar credit amount are listed but
                  not counted, and monthly credits are counted for one month.
                </p>
              </section>
            ) : null}

            <section aria-labelledby="stack-order">
              <h2 id="stack-order">How to apply, in order</h2>
              <ol className="guide-steps">
                <li>
                  Start with the open programs. In each layer below they come
                  first, largest amount first.
                </li>
                <li>
                  Pick one cloud, then add model APIs, data and tools you will
                  really use. Many credits expire, so apply when you are ready
                  to build.
                </li>
                <li>
                  Read who can apply before you start. Many programs only take
                  new customers, so check before you open a paid plan.
                </li>
                <li>
                  Leave the gated programs for last: the ones marked as
                  mentioning an investor, an accelerator or a partner. Ask your investor or
                  accelerator which ones it can refer you to.
                </li>
              </ol>
            </section>

            {layers.length > 0 ? (
              <>
                <nav className="guide-jump" aria-label="Layers">
                  {layers.map((layer) => (
                    <a key={layer.id} href={`#layer-${layer.id}`}>
                      {LAYER_LABELS[layer.id]} ({layer.offers.length})
                    </a>
                  ))}
                </nav>
                {layers.map((layer) => (
                  <section
                    key={layer.id}
                    aria-labelledby={`layer-${layer.id}`}
                  >
                    <h2 id={`layer-${layer.id}`}>{LAYER_LABELS[layer.id]}</h2>
                    <ul className="guide-list" role="list">
                      {layer.offers.map((offer) => (
                        <StackRow key={offer.slug} offer={offer} />
                      ))}
                    </ul>
                  </section>
                ))}
              </>
            ) : (
              <section>
                <h2>No live startup programs right now</h2>
                <p>
                  <a href="./index.html">Browse the live offers</a> in the
                  meantime.
                </p>
              </section>
            )}
          </div>
        </main>
        <SiteFooter current="startup-credits" />
      </div>
      <StructuredData page="startup-credits" name={title} baseUrl={baseUrl} />
    </>
  );
}
