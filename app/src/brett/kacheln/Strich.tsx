import type { CSSProperties } from "react";
import type { BrettElement } from "../../../../typen/BrettElement";
import { EINHEIT } from "../geometrie";

/**
 * A freehand stroke (0.6, A4): its points as one path, in the box around them, so the board
 * measures it like every tile. Only the line itself takes the pointer (a wider, unseen one, to
 * grab and erase it); the box around it never blocks what lies under it.
 */
export function StrichKachel({ el, style }: { el: Extract<BrettElement, { art: "strich" }>; style?: CSSProperties }) {
  const xs = el.punkte.map((p) => p[0]), ys = el.punkte.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const px = (n: number) => Math.round(n * EINHEIT * 10) / 10;
  // `z` closes a single point onto itself: with round caps it draws as a dot.
  const d = "M" + el.punkte.map(([x, y]) => `${px(x - x0)},${px(y - y0)}`).join("L") + (el.punkte.length === 1 ? "z" : "");
  return (
    <div
      className="brett-el brett-strich"
      data-id={el.id}
      style={{ ...style, left: px(x0), top: px(y0), width: px(Math.max(...xs) - x0), height: px(Math.max(...ys) - y0) }}
    >
      <svg aria-hidden="true">
        <path d={d} strokeWidth={(el.breite ?? 0.2) * EINHEIT} />
        <path className="brett-strich-griff" d={d} />
      </svg>
    </div>
  );
}
