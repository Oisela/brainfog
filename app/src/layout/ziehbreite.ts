import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { lies, loesche, schreib } from "../einstellungen/speicher";

/** A width a handle on its left edge sets, kept on this device. */
export interface ZiehGrenzen {
  key: string;
  standard: number;
  min: number;
  max: number;
  /** How far one arrow key moves it. */
  schritt: number;
  /** A tighter upper limit from the window right now. */
  grenze?: () => number;
  /** Screen pixels per unit (for a width in percent of its frame); 1 for pixels. */
  proPx?: () => number;
}

/** The remembered width; outside the limits or unreadable the default. */
export function gemerkteBreite(gemerkt: string | null, g: Pick<ZiehGrenzen, "min" | "max" | "standard">): number {
  const n = gemerkt ? Number(gemerkt) : NaN;
  return Number.isFinite(n) && n >= g.min && n <= g.max ? n : g.standard;
}

/**
 * The width of the part right of a handle (tutor bar, right side of the tutor window): dragging
 * or the arrow keys move it within its limits, a double click brings back the default.
 */
export function useZiehBreite(g: ZiehGrenzen) {
  const oben = () => Math.min(g.max, g.grenze?.() ?? g.max);
  const [breite, setBreite] = useState(() => Math.min(gemerkteBreite(lies(g.key), g), oben()));
  const breiteRef = useRef(breite);
  breiteRef.current = breite;
  // When the storage key switches (e.g. per-page Tutor widths), load that page's saved width.
  useEffect(() => {
    const neu = Math.min(gemerkteBreite(lies(g.key), g), oben());
    breiteRef.current = neu;
    setBreite(neu);
  }, [g.key]);
  const ziehen = useRef<{ x: number; start: number } | null>(null);
  // Over an iframe (applet, board, PDF) the pointer events go to the frame, not the handle; the
  // class takes the frames out of the way while dragging (base.css).
  useEffect(() => () => document.documentElement.classList.remove("zieht"), []);

  function setze(neu: number): number {
    const b = Math.min(Math.max(neu, g.min), oben());
    breiteRef.current = b;
    setBreite(b);
    return b;
  }
  function ende(e: PointerEvent<HTMLElement>, merken: boolean) {
    if (!ziehen.current) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    ziehen.current = null;
    document.documentElement.classList.remove("zieht");
    if (merken) schreib(g.key, String(breiteRef.current));
  }

  const griff = {
    role: "separator",
    tabIndex: 0,
    "aria-orientation": "vertical" as const,
    "aria-valuenow": Math.round(breite),
    "aria-valuemin": g.min,
    "aria-valuemax": g.max,
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      // Clamp start to the current upper limit so dragging after shrinking the window has no dead zone.
      ziehen.current = { x: e.clientX, start: Math.min(breiteRef.current, oben()) };
      document.documentElement.classList.add("zieht");
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      if (ziehen.current) setze(ziehen.current.start + (ziehen.current.x - e.clientX) / (g.proPx?.() ?? 1));
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => ende(e, true),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => ende(e, false),
    onDoubleClick() {
      setze(g.standard);
      loesche(g.key);
    },
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const basis = Math.min(breiteRef.current, oben());
      schreib(g.key, String(setze(basis + (e.key === "ArrowLeft" ? g.schritt : -g.schritt))));
    },
  };
  return { breite, griff };
}
