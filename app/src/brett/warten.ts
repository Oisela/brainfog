/**
 * The status line of a running preparation (T6j): what it does now, how long the model has been
 * quiet, and from when that counts as stuck. Pure, so the thresholds are tested without a window.
 */

/** Below this a quiet model is normal: thinking and tool calls take that long (LV1982). */
export const HAENGT_AB_S = 180;

/**
 * Seconds of silence from which the window warns: 180 s, or twice the longest pause this run already
 * had and came back from, so a slow model that keeps answering is not called stuck.
 */
export function haengtAb(laengstePauseMs: number): number {
  return Math.max(HAENGT_AB_S, Math.ceil((2 * laengstePauseMs) / 1000));
}

/** „Claude Opus 5.5 · Claude-Abo“ → „Claude Opus 5.5“; unknown: „das Modell“. */
export function modellKurz(name: string | null | undefined): string {
  return name?.split(" · ")[0].trim() || "das Modell";
}

/** Always one line with the step and a time, never „Anbieter“. */
export function machtGerade(o: { was: string; zeichen: number; stilleS: number; modell: string }): string {
  return o.zeichen > 0 && o.stilleS < 2
    ? `macht gerade: ${o.was} · ${o.modell} schreibt (${o.zeichen} Zeichen)`
    : `macht gerade: ${o.was} · wartet seit ${o.stilleS} s auf ${o.modell}`;
}

/** The longest pause so far, updated when something arrives at `jetzt`. */
export function pauseNach(l: { letzteAktivitaet: number; pause?: number }, jetzt: number): number {
  return Math.max(l.pause ?? 0, jetzt - l.letzteAktivitaet);
}
