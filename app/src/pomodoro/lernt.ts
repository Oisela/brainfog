import { useEffect } from "react";

// Whether right now somebody is really learning. A view that is a place of learning says so with
// `useLernt`; the mock exam on purpose does not, so no clock runs and no break can come there.

/**
 * Without any sign of life for this long, nobody is learning: the same limit as for the learning
 * time (`PAUSE_AB_MIN` in `lern_core::lernzeit`), so working on paper still counts.
 */
export const RUHE_NACH_MS = 10 * 60_000;

let angemeldet = 0;
let letzteRegung = 0;

/** Any input. Clicks inside an applet do not arrive here, its steps do through `useLernt`. */
export function regung(jetzt: number = Date.now()): void {
  letzteRegung = jetzt;
}

export function lerntGerade(jetzt: number = Date.now()): boolean {
  // The system clock was set back: a sign of life in the future would count for all that time.
  if (jetzt < letzteRegung) letzteRegung = jetzt;
  return angemeldet > 0 && jetzt - letzteRegung < RUHE_NACH_MS;
}

/** While `aktiv`, this view counts as learning; a new `stand` is a sign of life. */
export function useLernt(aktiv: boolean, stand?: unknown): void {
  useEffect(() => {
    if (!aktiv) return;
    angemeldet += 1;
    return () => {
      angemeldet -= 1;
    };
  }, [aktiv]);
  useEffect(() => {
    if (aktiv) regung();
  }, [aktiv, stand]);
}
