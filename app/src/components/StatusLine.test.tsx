import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Breadcrumbs } from "./Breadcrumbs";
import { StatusLine } from "./StatusLine";

// #930: separators belong BETWEEN items. The status line draws them in CSS
// off `.od-status-item + .od-status-item`, so the markup must hold one item
// per fact and no separator node of its own; the breadcrumb renders its
// glyph inside every crumb but the first.
describe("StatusLine (#930)", () => {
  it("wraps each fact in one item and renders no separator node", () => {
    const { container } = render(
      <StatusLine>
        <span className="status">ongoing</span>
        {"Black Friday"}
        <>
          checked <time dateTime="2026-12-15">Dec 15, 2026</time>
        </>
      </StatusLine>,
    );
    const items = container.querySelectorAll(
      "p.od-statusline > .od-status-items > .od-status-item",
    );
    expect(Array.from(items, (item) => item.textContent)).toEqual([
      "ongoing",
      "Black Friday",
      "checked Dec 15, 2026",
    ]);
    expect(container.querySelector(".sep")).toBeNull();
    expect(container.textContent).not.toContain("·");
  });

  it("drops null and false children so a skipped fact leaves no gap item", () => {
    const { container } = render(
      <StatusLine>
        <span>first</span>
        {null}
        {false}
        <span>last</span>
      </StatusLine>,
    );
    expect(container.querySelectorAll(".od-status-item")).toHaveLength(2);
  });
});

describe("Breadcrumbs separators (#930)", () => {
  it("renders a separator only between crumbs, inside the later crumb", () => {
    const { container } = render(
      <Breadcrumbs
        page="deal"
        slug="x"
        title="A deal"
        baseUrl="https://example.test"
      />,
    );
    const crumbs = container.querySelectorAll(".breadcrumbs-list > li");
    expect(crumbs).toHaveLength(3);
    expect(container.querySelectorAll(".breadcrumbs-separator")).toHaveLength(
      2,
    );
    expect(crumbs[0].querySelector(".breadcrumbs-separator")).toBeNull();
    for (const crumb of Array.from(crumbs).slice(1)) {
      const sep = crumb.firstElementChild;
      expect(sep?.classList.contains("breadcrumbs-separator")).toBe(true);
      expect(sep?.getAttribute("aria-hidden")).toBe("true");
    }
  });
});
