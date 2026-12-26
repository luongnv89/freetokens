import {
  newsletter,
  type DigestBlock,
  type DigestInline,
} from "../lib/newsletter";
import { Breadcrumbs } from "./Breadcrumbs";
import { NewsletterSignup } from "./NewsletterSignup";
import { IconSprite } from "./OfferRow";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";
import { StructuredData } from "./StructuredData";

function Inline({ parts }: { parts: DigestInline }) {
  return parts.map((part, i) =>
    typeof part === "string" ? (
      part
    ) : (
      <a key={i} href={part[1]}>
        {part[0]}
      </a>
    ),
  );
}

function Block({ block }: { block: DigestBlock }) {
  const [first] = block.items;
  switch (block.type) {
    case "title":
      return (
        <p>
          <strong>
            <Inline parts={first} />
          </strong>
        </p>
      );
    case "heading":
      return (
        <h3>
          <Inline parts={first} />
        </h3>
      );
    case "p":
      return (
        <p>
          <Inline parts={first} />
        </p>
      );
    default: {
      const List = block.type;
      return (
        <List>
          {block.items.map((item, i) => (
            <li key={i}>
              <Inline parts={item} />
            </li>
          ))}
        </List>
      );
    }
  }
}

/** /newsletter.html (#1015). Built only while a signup form is configured. */
export default function NewsletterPage({ baseUrl }: { baseUrl?: string }) {
  const sample = newsletter()?.sample ?? [];
  return (
    <>
      <IconSprite />
      <div className="wrap">
        <main>
          <SiteHeader />
          <header className="masthead masthead-home">
            <Breadcrumbs page="newsletter" baseUrl={baseUrl} />
            <p className="kicker">free ai credits &middot; newsletter</p>
            <h1>The Friday email</h1>
            <p className="tagline">
              One short email a week: the best new free AI credits, what is
              ending soon, and what we pulled because it ended.
            </p>
          </header>
          <NewsletterSignup id="nl-email" sampleLink={false} />
          {sample.length > 0 ? (
            <div className="policy">
              <section aria-labelledby="newsletter-sample">
                <h2 id="newsletter-sample">Sample issue</h2>
                <p className="muted">
                  An example built from this site&rsquo;s listings. Offers in
                  it may have ended since.
                </p>
                {sample.map((block, i) => (
                  <Block key={i} block={block} />
                ))}
              </section>
            </div>
          ) : null}
        </main>
        <SiteFooter current="newsletter" />
      </div>
      <StructuredData page="newsletter" baseUrl={baseUrl} />
    </>
  );
}
