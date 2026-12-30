import type { OffersIndex } from "./lib/offers";
import type { DetailsMap } from "./lib/offerDetails";
import { type Route, resolveRoute } from "./routes";
import HomePage from "./components/HomePage";
import ArchivePage from "./components/ArchivePage";
import UnverifiedPage from "./components/UnverifiedPage";
import LeadDetailPage from "./components/LeadDetailPage";
import DealsPage from "./components/DealsPage";
import DealDetailPage from "./components/DealDetailPage";
import HackathonsPage from "./components/HackathonsPage";
import StartupCreditsPage from "./components/StartupCreditsPage";
import EndedPage from "./components/EndedPage";
import { EMPTY_GUIDES, type GuidesData } from "./lib/guides";
import { EMPTY_LEADS, type LeadsIndex } from "./lib/leads";
import PrivacyPage from "./components/PrivacyPage";
import AboutPage from "./components/AboutPage";
import NewsletterPage from "./components/NewsletterPage";
import OfferDetailPage from "./components/OfferDetailPage";
import { ConsentBanner } from "./components/ConsentBanner";
import { CustatsBanner } from "./components/CustatsBanner";

export default function App({
  index,
  details,
  leads,
  guides,
  route,
  baseUrl,
}: {
  index: OffersIndex;
  /** Aggregate details map; undefined when the client never loaded it. */
  details?: DetailsMap;
  /** Unverified leads (#660); loaded only on the unverified + lead routes. */
  leads?: LeadsIndex;
  /** Guide pages data (#1016); loaded only on those two routes. */
  guides?: GuidesData;
  route?: Route;
  baseUrl?: string;
}) {
  const r = route ?? resolveRoute();
  let page;
  switch (r.page) {
    case "archive":
      page = <ArchivePage index={index} baseUrl={baseUrl} />;
      break;
    case "unverified":
      page = <UnverifiedPage leads={leads ?? EMPTY_LEADS} baseUrl={baseUrl} />;
      break;
    case "lead":
      page = (
        <LeadDetailPage
          leads={leads ?? EMPTY_LEADS}
          slug={r.slug}
          baseUrl={baseUrl}
        />
      );
      break;
    case "deals":
      page = <DealsPage index={index} baseUrl={baseUrl} />;
      break;
    case "deal":
      page = <DealDetailPage index={index} slug={r.slug} baseUrl={baseUrl} />;
      break;
    case "hackathons":
      page = <HackathonsPage index={index} baseUrl={baseUrl} />;
      break;
    case "startup-credits":
      page = (
        <StartupCreditsPage guides={guides ?? EMPTY_GUIDES} baseUrl={baseUrl} />
      );
      break;
    case "ended":
      page = <EndedPage guides={guides ?? EMPTY_GUIDES} baseUrl={baseUrl} />;
      break;
    case "privacy":
      page = <PrivacyPage baseUrl={baseUrl} />;
      break;
    case "about":
      page = <AboutPage index={index} baseUrl={baseUrl} />;
      break;
    case "newsletter":
      page = <NewsletterPage baseUrl={baseUrl} />;
      break;
    case "detail":
      page = <OfferDetailPage
        index={index}
        slug={r.slug}
        details={details}
        baseUrl={baseUrl}
      />;
      break;
    default:
      page = <HomePage index={index} baseUrl={baseUrl} />;
  }
  return (
    <>
      <CustatsBanner />
      {page}
      <ConsentBanner />
    </>
  );
}
