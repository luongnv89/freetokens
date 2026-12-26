/** Text with links: plain strings and [label, href] pairs. */
export type DigestInline = (string | [string, string])[];

export type DigestBlock = {
  type: "title" | "heading" | "p" | "ul" | "ol";
  items: DigestInline[];
};

/** Build-time signup settings from config/newsletter.yaml (#1015). */
export type Newsletter = {
  provider: string;
  action: string;
  emailField: string;
  hidden: [string, string][];
  /** The newest digest draft, shown as the sample issue. */
  sample: DigestBlock[];
};
