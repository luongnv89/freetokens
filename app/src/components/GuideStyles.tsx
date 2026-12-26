/**
 * Styles of the two guide pages (#1016), inlined like SiteStats' rail so no
 * other page downloads them. Facts sit on their own wrapping lines with no "·"
 * between them, so nothing dangles at a line edge on a phone (#931).
 */
const GUIDE_CSS =
  ".guide{max-width:46rem;display:flex;flex-direction:column;gap:2rem}" +
  ".guide h2{font-family:var(--font-serif);font-size:1.5rem;font-weight:600;" +
  "letter-spacing:-.012em;margin:0 0 .5rem}" +
  ".guide p{margin:.35rem 0;overflow-wrap:break-word}" +
  ".guide a{color:var(--ink);text-decoration:underline;" +
  "text-decoration-color:var(--green);text-decoration-thickness:2px;" +
  "text-underline-offset:3px}" +
  ".guide-steps{margin:.35rem 0;padding-left:1.25rem}" +
  ".guide-steps li{margin:.35rem 0}" +
  ".guide-jump{display:flex;flex-wrap:wrap;gap:.4rem 1.1rem}" +
  ".guide-list{list-style:none;margin:0;padding:0}" +
  ".guide-list>li{padding:.9rem 0;border-top:1px solid var(--hairline)}" +
  ".guide-name{font-weight:600}" +
  ".guide-muted{color:var(--gray);font-size:.85rem}" +
  ".guide-reason{overflow-wrap:anywhere}" +
  "@media(pointer:coarse){.guide-name a,.guide-jump a{display:inline-flex;" +
  "align-items:center;min-height:44px}}";

export function GuideStyles() {
  return <style>{GUIDE_CSS}</style>;
}
