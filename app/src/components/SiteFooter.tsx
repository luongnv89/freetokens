import { Fragment } from "react";
import { BrandMark } from "./BrandMark";
import { NewsletterSignup } from "./NewsletterSignup";
import { Button } from "./ui/button";
import { isTrackingConfigured, showConsentBanner } from "../lib/analytics";
import { newsletter } from "../lib/newsletter";

const CONTACT_LINKS = [
  ["X", "https://x.com/luongnv89"],
  ["LinkedIn", "https://linkedin.com/in/luongnv89"],
  ["Website", "https://luongnv.com"],
] as const;

/**
 * Shared footer chrome for every page (build.py _foot_nav + _contact_nav).
 * `depth` is the page's directory distance from site root (0 for
 * index/archive/privacy, 1 for offers/<slug>.html) and prefixes every href
 * so links stay relative and deploy-base safe (#60).
 * TrafficStrip no longer mounts here: the header carries it on every route,
 * and its ids must resolve to exactly one element per page.
 */
export function SiteFooter({
  depth = 0,
  current,
}: {
  depth?: number;
  current?:
    | "home"
    | "archive"
    | "unverified"
    | "deals"
    | "hackathons"
    | "startup-credits"
    | "ended"
    | "privacy"
    | "about"
    | "newsletter";
}) {
  const up = "../".repeat(depth);
  const homeHref = `${up || "./"}index.html`;
  const trackingOn = isTrackingConfigured();
  return (
    <footer className="foot" id="site-footer">
      <p className="foot-brand">
        <a href={homeHref}>
          <BrandMark depth={depth} size={24} />
        </a>
      </p>
      {/* The newsletter page's own form is the only one it needs. */}
      {current === "newsletter" ? null : (
        <NewsletterSignup id="nl-email-foot" depth={depth} />
      )}
      <nav className="foot-nav" aria-label="Site">
        <a
          href={homeHref}
          aria-current={current === "home" ? "page" : undefined}
        >
          Offers
        </a>
        <span aria-hidden="true">&middot;</span>
        <a
          href={`${up}archive.html`}
          aria-current={current === "archive" ? "page" : undefined}
        >
          Archive
        </a>
        <span aria-hidden="true">&middot;</span>
        <a
          href={`${up}unverified.html`}
          aria-current={current === "unverified" ? "page" : undefined}
        >
          Unverified
        </a>
        <span aria-hidden="true">&middot;</span>
        <a
          href={`${up}deals.html`}
          aria-current={current === "deals" ? "page" : undefined}
        >
          Deals
        </a>
        <span aria-hidden="true">&middot;</span>
        <a
          href={`${up}hackathons.html`}
          aria-current={current === "hackathons" ? "page" : undefined}
        >
          Hackathons
        </a>
        <span aria-hidden="true">&middot;</span>
        <a
          href={`${up}startup-credits.html`}
          aria-current={current === "startup-credits" ? "page" : undefined}
        >
          Startup credits
        </a>
        <span aria-hidden="true">&middot;</span>
        <a
          href={`${up}ended.html`}
          aria-current={current === "ended" ? "page" : undefined}
        >
          Ended offers
        </a>
        <span aria-hidden="true">&middot;</span>
        <a
          href={`${up}about.html`}
          aria-current={current === "about" ? "page" : undefined}
        >
          About
        </a>
        <span aria-hidden="true">&middot;</span>
        <a
          href={`${up}privacy.html`}
          aria-current={current === "privacy" ? "page" : undefined}
        >
          Privacy policy
        </a>
        <span aria-hidden="true">&middot;</span>
        <a href={`${up}feed.xml`}>RSS</a>
        {newsletter() ? (
          <>
            <span aria-hidden="true">&middot;</span>
            <a
              href={`${up}newsletter.html`}
              aria-current={current === "newsletter" ? "page" : undefined}
            >
              Newsletter
            </a>
          </>
        ) : null}
      </nav>
      <nav className="foot-nav" aria-label="Contact">
        {CONTACT_LINKS.map(([label, url], i) => (
          <Fragment key={label}>
            {i > 0 && <span aria-hidden="true">&middot;</span>}
            <a href={url} target="_blank" rel="noopener noreferrer">
              {label}
            </a>
          </Fragment>
        ))}
      </nav>
      <p className="foot-credit">
        Logo designed with the{" "}
        <a
          href="https://github.com/luongnv89/skills/tree/main/skills/logo-designer"
          target="_blank"
          rel="noopener noreferrer"
        >
          logo-designer skill
        </a>
        {" "}&middot;{" "}
        <a href={`${up}brand-showcase.html`}>Brand showcase</a>
      </p>
      {trackingOn ? (
        <p className="foot-consent">
          <Button
            type="button"
            id="ft-consent-settings"
            variant="unstyled"
            className="consent-settings"
            onClick={() => showConsentBanner()}
          >
            Cookie settings
          </Button>
        </p>
      ) : null}
    </footer>
  );
}
