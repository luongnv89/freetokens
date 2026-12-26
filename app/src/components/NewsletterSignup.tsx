import { newsletter, newsletterRecipient } from "../lib/newsletter";

/**
 * Newsletter signup (#1015): a plain HTML form that posts straight to the
 * configured provider, so it works without JavaScript and loads nothing from
 * a third party. Renders nothing while no form URL is configured. `id` must
 * be unique per page: a page can carry this block in its body and its footer.
 */
export function NewsletterSignup({
  id,
  depth = 0,
  sampleLink = true,
}: {
  id: string;
  depth?: number;
  sampleLink?: boolean;
}) {
  const config = newsletter();
  if (!config) return null;
  const up = "../".repeat(depth);
  return (
    <form className="nl" action={config.action} method="post">
      <label htmlFor={id}>
        Every Friday: the 5 best new free AI credits, each checked on its
        official page.
      </label>
      <div className="nl-row">
        <input
          type="email"
          id={id}
          name={config.emailField}
          autoComplete="email"
          placeholder="you@example.com"
          required
        />
        <button type="submit">Subscribe</button>
      </div>
      {config.hidden.map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <p>
        {`Your address goes to ${newsletterRecipient(config)}, which sends the email. `}
        {sampleLink ? (
          <>
            <a href={`${up}newsletter.html`}>See a sample issue</a>
            {" or the "}
          </>
        ) : (
          "See the "
        )}
        <a href={`${up}privacy.html`}>privacy policy</a>.
      </p>
    </form>
  );
}
