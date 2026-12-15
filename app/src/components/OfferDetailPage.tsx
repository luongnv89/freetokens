import { useMemo } from "react";
import {
  AMBASSADOR_NOTE,
  CATEGORY_LABELS,
  atHandle,
  humanDate,
  isAmbassador,
  isCommunity,
  isXPost,
  type OffersIndex,
} from "../lib/offers";
import { ftFormatCount } from "../lib/analytics";
import { useOfferViews } from "../lib/offerStats";
import {
  claimSteps,
  type DetailsMap,
  type OfferDetail,
} from "../lib/offerDetails";
import { offerAbsoluteUrl } from "../lib/site";
import type { Offer } from "../lib/offers";
import {
  CategoryBadge,
  ReviewStatusBadge,
  SignupBadge,
  VerificationBadge,
} from "./Badge";
import { ApplyPrompt } from "./ApplyPrompt";
import { ClaimChecklist } from "./ClaimChecklist";
import { CommunityBadge, CommunityPanel } from "./CommunityOffer";
import { CopyLinkButton } from "./CopyLinkButton";
import { IconSprite } from "./OfferRow";
import { SocialProofList } from "./SocialProofList";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";
import { Breadcrumbs } from "./Breadcrumbs";
import { StructuredData } from "./StructuredData";
import { TrustLegend } from "./TrustLegend";

function relatedOffers(index: OffersIndex, current: Offer, limit = 4): Offer[] {
  const sameCategory = index.offers.filter(
    (o) => o.category === current.category && o.slug !== current.slug,
  );
  const active = sameCategory.filter((o) => o.status !== "expired");
  const expired = sameCategory.filter((o) => o.status === "expired");
  active.sort((a, b) => b.verified_date.localeCompare(a.verified_date));
  expired.sort((a, b) => b.verified_date.localeCompare(a.verified_date));
  return [...active, ...expired].slice(0, limit);
}

/**
 * The outbound claim link. Rendered twice per offer — once in the hero beside
 * the amount, once after the claim steps — so the conversion action is
 * reachable without scrolling past the facts table. Both copies carry the
 * same data-ft-* hooks, which is what attributes the GA4 offer_click event.
 */
function ClaimCta({ offer }: { offer: Offer }) {
  // A community listing's source is the post itself (#748), so the button
  // names the post rather than promising a provider page.
  const label = isCommunity(offer)
    ? isXPost(offer.source_url)
      ? `Open ${atHandle(offer.community.shared_by.handle)}'s post on X`
      : `Open ${atHandle(offer.community.shared_by.handle)}'s post`
    : `Claim at ${offer.provider}`;
  return (
    <a
      className="od-cta"
      href={offer.source_url}
      target="_blank"
      rel="noopener noreferrer"
      data-ft-offer-id={offer.slug}
      data-ft-provider={offer.provider}
      data-ft-offer-category={offer.category}
      data-ft-outbound="true"
    >
      {label} <span aria-hidden="true">&#8599;</span>
    </a>
  );
}

/**
 * Related offers, as cards rather than a bullet list.
 *
 * This was the one block on the page still rendering as an unstyled document:
 * a <ul> of underlined titles with the provider and the whole amount string
 * trailing after an em dash. It listed the same objects the home page renders
 * as rows and the shelf renders as cards, in a third shape that matched
 * neither, so arriving here from the listing felt like leaving the site.
 *
 * The category spine is the same one the ledger row and the hot shelf use.
 * Every card in this block shares one hue by construction — they are related
 * BECAUSE they share a category — so the spine reads as a group marker here
 * rather than as a per-item label.
 */
function RelatedOffers({
  current,
  index,
}: {
  current: Offer;
  index: OffersIndex;
}) {
  const related = relatedOffers(index, current);
  if (related.length === 0) return null;
  const label =
    CATEGORY_LABELS[current.category] ?? current.category.replace(/_/g, " ");
  return (
    <nav className="od-related" aria-labelledby="od-related-head">
      <h2 id="od-related-head">More in {label}</h2>
      <ul className="od-related-list">
        {related.map((offer) => (
          <li
            key={offer.slug}
            className="od-related-card"
            data-category={offer.category}
          >
            <span className="od-related-prov">{offer.provider}</span>
            <a
              className="od-related-title"
              href={`${offer.slug}.html`}
              aria-label={`View details for ${offer.title}`}
            >
              {offer.title}
            </a>
            <span className="od-related-amount">{offer.amount}</span>
            {offer.status === "expired" ? (
              <span className="od-related-flag">Expired</span>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="od-related-more">
        <a href="../index.html">Browse all offers</a>
        {" · "}
        <a href="../archive.html">Browse the archive</a>
      </p>
    </nav>
  );
}

/**
 * Offer detail page (F2 / #60, full content port #128). Everything the
 * page shows is real data from the frozen contract plus optional
 * `src/data/details.json`, server-rendered so a JS-off deep link to
 * /offers/<slug>.html renders the full document. An unknown slug renders
 * the graceful not-found state instead of throwing during hydration.
 * Offers without a details document still render the summary card and
 * fallback claim steps without layout breakage.
 */
export default function OfferDetailPage({
  index,
  slug,
  details,
  baseUrl,
}: {
  index: OffersIndex;
  slug: string;
  details?: DetailsMap;
  baseUrl?: string;
}) {
  const offer = index.offers.find((o) => o.slug === slug);
  const detail: OfferDetail | undefined = offer
    ? details?.[offer.slug]
    : undefined;
  const viewSlug = useMemo(() => [slug], [slug]);
  const views = useOfferViews(viewSlug);
  const viewCount = offer ? views[offer.slug] : null;
  const community = offer && isCommunity(offer) ? offer.community : null;
  return (
    <>
      <IconSprite />
      <div className="wrap">
        <main>
          <SiteHeader depth={1} pageViews={false} />
          <Breadcrumbs
            page="detail"
            slug={offer?.slug ?? slug}
            title={offer?.title ?? "Offer not found"}
            baseUrl={baseUrl}
          />
          {offer ? (
            <article className="offer-detail">
              <p className="od-back">
                <a href="../index.html">&larr; All offers</a>
              </p>
              <header className="masthead masthead-offer">
                <p className="kicker">
                  <CategoryBadge offer={offer} hrefPrefix="../" />
                </p>
                <h1>{offer.title}</h1>
                <p className="count">{offer.provider}</p>
              </header>
              {/* The hero states WHICH offer this is and how trustworthy it is;
                what it gives you now lives once, in the facts rail, instead of
                twice. The amount used to run here as a second headline at
                nearly the title's weight and then repeat verbatim as a table
                row directly beneath — two competing first lines saying the
                same thing. */}
              <div className="od-hero">
                <div className="od-hero-metrics">
                  {typeof viewCount === "number" && (
                    <p className="ft-stat od-views">
                      <strong>{ftFormatCount(viewCount)}</strong>{" "}
                      <span className="ft-stat-label">views</span>
                    </p>
                  )}
                </div>
                <p className="od-statusline mono">
                  {offer.status === "expired" ? (
                    <span className="status">ended</span>
                  ) : offer.expiry_date ? (
                    <span className="status">
                      expires{" "}
                      <time dateTime={offer.expiry_date}>
                        {humanDate(offer.expiry_date)}
                      </time>
                    </span>
                  ) : (
                    <span className="status">
                      <span className="dot" aria-hidden="true"></span>ongoing
                    </span>
                  )}
                  <span className="sep" aria-hidden="true">
                    &middot;
                  </span>
                  <SignupBadge offer={offer} hrefPrefix="../" />
                  <span className="sep" aria-hidden="true">
                    &middot;
                  </span>
                  {/* Community listings (#748) show the community badge as
                      their only trust label: no evidence level, no review
                      status — freetokens checks neither. */}
                  {community ? (
                    <CommunityBadge />
                  ) : (
                    <>
                      <VerificationBadge offer={offer} hrefPrefix="../" />
                      <span className="sep" aria-hidden="true">
                        &middot;
                      </span>
                      <ReviewStatusBadge offer={offer} />
                    </>
                  )}
                  <span className="sep" aria-hidden="true">
                    &middot;
                  </span>
                  {community ? "added" : "checked"}{" "}
                  <time dateTime={offer.verified_date}>
                    {humanDate(offer.verified_date)}
                  </time>
                </p>
              </div>
              {/* The rail. On a wide screen it sits beside the prose and sticks
                to the viewport, so the facts and the claim button are readable
                from anywhere on the page instead of only where they happen to
                fall. On a phone it is just the next block after the hero,
                which puts the amount and the button above the fold. It stays
                BEFORE .od-body in the DOM on purpose: the table has to precede
                the prose for reading order, and grid placement handles the
                visual column without reordering the document. */}
              <aside className="od-rail" aria-label="Offer summary">
                {/* Ambassador programs (#918) need an application, selection
                    and content work; the rail states it before the claim
                    button so nobody mistakes one for a freebie. */}
                {isAmbassador(offer) ? (
                  <p className="od-ambassador" role="note">
                    {AMBASSADOR_NOTE}
                  </p>
                ) : null}
                {offer.status !== "expired" ? (
                  <p className="od-hero-cta">
                    <ClaimCta offer={offer} />
                    <span className="od-cta-note">
                      {community
                        ? "Opens the post. Not verified by freetokens."
                        : `Opens ${offer.provider}. This site takes no cut.`}
                    </span>
                  </p>
                ) : (
                  <p className="od-ended od-ended-rail">
                    This offer ended &mdash; nothing here is claimable anymore.
                  </p>
                )}
                <section className="od-facts" aria-label="Key offer details">
                  <h2>Details</h2>
                  <table className="od-table">
                    <tbody>
                      <tr>
                        <th scope="row">Provider</th>
                        <td>{offer.provider}</td>
                      </tr>
                      <tr>
                        <th scope="row">Amount</th>
                        <td className="mono od-amount">{offer.amount}</td>
                      </tr>
                      <tr>
                        <th scope="row">Category</th>
                        <td>
                          <CategoryBadge offer={offer} hrefPrefix="../" />
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">Sign-up</th>
                        <td>
                          <SignupBadge offer={offer} hrefPrefix="../" />
                        </td>
                      </tr>
                      <tr>
                        <th scope="row">Ends</th>
                        <td>
                          {offer.status === "expired" ? (
                            <>ended</>
                          ) : offer.expiry_date ? (
                            <time dateTime={offer.expiry_date}>
                              {humanDate(offer.expiry_date)}
                            </time>
                          ) : (
                            <>ongoing &mdash; no fixed end date</>
                          )}
                        </td>
                      </tr>
                      {community ? (
                        <tr>
                          <th scope="row">Listing</th>
                          <td>
                            <CommunityBadge />
                          </td>
                        </tr>
                      ) : (
                        <>
                          <tr>
                            <th scope="row">Verification</th>
                            <td>
                              <VerificationBadge
                                offer={offer}
                                hrefPrefix="../"
                              />
                            </td>
                          </tr>
                          <tr>
                            <th scope="row">Review status</th>
                            <td>
                              <ReviewStatusBadge offer={offer} />
                            </td>
                          </tr>
                        </>
                      )}
                      <tr>
                        <th scope="row">
                          {community ? "Added" : "Last checked"}
                        </th>
                        <td>
                          <time dateTime={offer.verified_date}>
                            {humanDate(offer.verified_date)}
                          </time>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </section>
              </aside>
              <div className="od-body">
                {detail?.summary ? (
                  <section className="od-brief">
                    <h2>The offer</h2>
                    <p className="od-summary">{detail.summary}</p>
                  </section>
                ) : null}
                {community ? (
                  <CommunityPanel community={community} title={offer.title} />
                ) : null}
                <ClaimChecklist slug={offer.slug} steps={claimSteps(detail)} />
                {/* Second CTA, at the end of the steps. Redundant on a desktop
                where the rail is stuck to the viewport, but on a phone the
                rail has long since scrolled away and this is the button that
                catches someone who just finished reading how to claim. */}
                {offer.status !== "expired" ? <ClaimCta offer={offer} /> : null}
                {/* Agent apply prompt (#625). Only for claimable offers — like
                the CTA, an ended offer has nothing left to apply for. */}
                {offer.status !== "expired" ? (
                  <ApplyPrompt
                    offer={offer}
                    detail={detail}
                    offerUrl={offerAbsoluteUrl(offer.slug, baseUrl)}
                  />
                ) : null}
                <SocialProofList
                  proofs={detail?.social_proof}
                  relPrefix="../"
                />
                <CopyLinkButton url={offerAbsoluteUrl(offer.slug, baseUrl)} />
              </div>
              <RelatedOffers current={offer} index={index} />
            </article>
          ) : (
            <section
              className="empty"
              style={{ "--i": 0 } as React.CSSProperties}
            >
              <h2>Offer not found</h2>
              <p>
                No offer lives at this address. It may have been renamed or
                removed from the directory.
              </p>
              <p>
                <a href="../index.html">Browse all live offers</a> instead.
              </p>
            </section>
          )}
          {/* Hover-free trust definitions (#507 / T4), kept at the bottom of
              the page as a reference: the facts rail names Verification, Review
              status and Last checked, and this block says what each of those
              words does and does not mean without requiring a hover. */}
          <TrustLegend />
        </main>
        <SiteFooter depth={1} />
      </div>
      {/* JSON-LD last: crawlers read the whole document, but FCP content parses first. */}
      <StructuredData
        page="detail"
        index={index}
        slug={slug}
        detail={detail ?? null}
        baseUrl={baseUrl}
      />
    </>
  );
}
