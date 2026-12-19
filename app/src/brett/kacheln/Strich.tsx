import type { CSSProperties } from "react";
import type { BrettElement } from "../../../../typen/BrettElement";
import { minute } from "../../vorlesung/stelle";
import { EINHEIT } from "../geometrie";

/**
 * A freehand stroke (0.6, A4): its points as one path, in the box around them, so the board
 * measures it like every tile. Only the line itself takes the pointer (a wider, unseen one, to
 * grab and erase it); the box around it never blocks what lies under it.
 */
export function StrichKachel({ el, style }: { el: Extract<BrettElement, { art: "strich" }>; style?: CSSProperties }) {
  if (el.punkte.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of el.punkte) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  const px = (n: number) => Math.round(n * EINHEIT * 10) / 10;
  // `z` closes a single point onto itself: with round caps it draws as a dot.
  const d = "M" + el.punkte.map(([x, y]) => `${px(x - x0)},${px(y - y0)}`).join("L") + (el.punkte.length === 1 ? "z" : "");
  const mitTon = !!el.tonspur_id && el.audio_ms !== undefined;
  return (
    <div
      className={`brett-el brett-strich${mitTon ? " mit-ton" : ""}`}
      data-id={el.id}
      data-tonspur={mitTon ? el.tonspur_id : undefined}
      data-audio-ms={mitTon ? el.audio_ms : undefined}
      title={mitTon ? `Antippen: Aufnahme ab ${minute(Math.floor(el.audio_ms! / 1000))} abspielen` : undefined}
      style={{ ...style, left: px(x0), top: px(y0), width: px(x1 - x0), height: px(y1 - y0) }}
    >
      <svg aria-hidden="true">
        <path d={d} strokeWidth={(el.breite ?? 0.2) * EINHEIT} />
        <path className="brett-strich-griff" d={d} />
      </svg>
    </div>
  );
}
