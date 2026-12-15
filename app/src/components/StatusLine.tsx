import { Children, type ReactNode } from "react";

/**
 * A detail page's status row (#930). Each child becomes one item. The "·"
 * between items is drawn in CSS (`.od-status-item + .od-status-item`), so a
 * separator only ever sits BETWEEN two items: it can never trail a line, and
 * the one in front of an item that starts a wrapped line is clipped rather
 * than left stray. Null and false children are dropped, so a conditional item
 * never leaves a doubled separator.
 */
export function StatusLine({ children }: { children: ReactNode }) {
  return (
    <p className="od-statusline mono">
      <span className="od-status-items">
        {Children.toArray(children).map((child, index) => (
          <span className="od-status-item" key={index}>
            {child}
          </span>
        ))}
      </span>
    </p>
  );
}
