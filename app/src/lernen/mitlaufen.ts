import type { SchrittAnsicht } from "./typen";

/**
 * The left column keeps every revealed step, so after a few steps the current one sits below
 * the visible part. Without following it the learner sees only the answer field on the right
 * (UI test 29. 10., U1). These helpers decide what to bring into view and where to scroll.
 */
export type MitlaufZiel = "schritt" | "hinweis" | "loesung" | "erklaerung";

/** What of the current step is on screen, compared between renders. */
export interface SchrittMarke {
  id: string;
  hinweise: number;
  loesung: boolean;
  erklaerung: boolean;
}

export function marke(s: SchrittAnsicht | null): SchrittMarke | null {
  if (!s) return null;
  return { id: s.id, hinweise: s.hinweise.length, loesung: s.loesung !== null, erklaerung: s.erklaerung !== null };
}

/** What newly appeared in the current step, or `null` if nothing needs to come into view. */
export function mitlaufZiel(vorher: SchrittMarke | null, jetzt: SchrittMarke | null): MitlaufZiel | null {
  if (!jetzt) return null;
  if (!vorher || vorher.id !== jetzt.id) return "schritt";
  if (jetzt.loesung && !vorher.loesung) return "loesung";
  if (jetzt.hinweise > vorher.hinweise) return "hinweis";
  if (jetzt.erklaerung && !vorher.erklaerung) return "erklaerung";
  return null;
}

interface Kante {
  top: number;
  bottom: number;
}

/** Breathing room between the target and the edge of the column. */
const RAND = 16;

/**
 * New `scrollTop` of the column (`spalte`, viewport coordinates) so that `el` is in view, or
 * `null` if it may stay. "anfang": the top of `el` goes to the top (a new step starts there).
 * "sichtbar": as little movement as possible (a new hint keeps its question in view where it
 * fits); a block taller than the column shows its beginning.
 */
export function neueScrollPosition(
  spalte: Kante,
  el: Kante,
  scrollTop: number,
  art: "anfang" | "sichtbar",
): number | null {
  let ziel: number;
  const hoehe = spalte.bottom - spalte.top;
  if (art === "anfang" || el.bottom - el.top > hoehe - 2 * RAND) {
    ziel = scrollTop + el.top - spalte.top - RAND;
  } else if (el.bottom > spalte.bottom) {
    ziel = scrollTop + el.bottom - spalte.bottom + RAND;
  } else if (el.top < spalte.top) {
    ziel = scrollTop + el.top - spalte.top - RAND;
  } else {
    return null;
  }
  ziel = Math.max(0, Math.round(ziel));
  return ziel === Math.round(scrollTop) ? null : ziel;
}

/**
 * Scrolls `spalte` to what appeared in step `id`. Only the column itself scrolls (not the
 * window, as `scrollIntoView` would). With reduced motion it jumps instead of gliding.
 */
export function bringeInSicht(spalte: HTMLElement, id: string, ziel: MitlaufZiel, ruhig: boolean): void {
  const artikel = [...spalte.querySelectorAll<HTMLElement>("[data-schritt]")].find((a) => a.dataset.schritt === id);
  if (!artikel) return;
  let el: Element | null = artikel;
  if (ziel === "hinweis") el = artikel.querySelector(".schritt-hinweise > li:last-child");
  else if (ziel === "loesung") el = artikel.querySelector(".schritt-loesung");
  if (!el) el = artikel;
  const top = neueScrollPosition(
    spalte.getBoundingClientRect(),
    el.getBoundingClientRect(),
    spalte.scrollTop,
    ziel === "schritt" ? "anfang" : "sichtbar",
  );
  if (top !== null) spalte.scrollTo({ top, behavior: ruhig ? "auto" : "smooth" });
}

