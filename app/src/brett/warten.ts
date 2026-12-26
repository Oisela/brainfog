/**
 * The status line of a running preparation (T6j): what it does now, how long the model has been
 * quiet, and from when that counts as stuck. Pure, so the thresholds are tested without a window.
 */

/** Below this a quiet model is normal: thinking and tool calls take that long (LV1982). */
export const HAENGT_AB_S = 180;

/** Silence timeout of the theory step, mirrors `THEORIE_FRISTEN.stille` in `tutor_uebung.rs` (#2708). */
export const THEORIE_STILLE_AB_S = 120;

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
export function machtGerade(o: {
  was: string;
  zeichen: number;
  stilleS: number;
  modell: string;
  /** Optional 1-based step position and total for clearer waiting status (#2986). */
  schrittNr?: number;
  schritteGesamt?: number;
  /** Optional silence limit in seconds: backend timeout or client warning threshold. */
  timeoutS?: number;
  fristArt?: "timeout" | "hinweis";
  /** Optional next step shown after the active one. */
  danach?: string;
}): string {
  const kopf =
    o.schrittNr !== undefined && o.schritteGesamt !== undefined
      ? `Schritt ${o.schrittNr}/${o.schritteGesamt}: ${o.was}`
      : `macht gerade: ${o.was}`;
  const frist =
    o.timeoutS !== undefined
      ? ` · ${o.fristArt === "timeout" ? "Timeout bei" : "Hinweis ab"} ${o.timeoutS} s`
      : "";
  const status =
    o.zeichen > 0 && o.stilleS < 2
      ? `${o.modell} schreibt (${o.zeichen} Zeichen)`
      : o.timeoutS !== undefined
        ? `${o.stilleS} s${frist} · wartet auf ${o.modell}`
        : `wartet seit ${o.stilleS} s auf ${o.modell}`;
  const weiter = o.danach ? ` · danach: ${o.danach}` : "";
  return `${kopf} · ${status}${weiter}`;
}

/** The longest pause so far, updated when something arrives at `jetzt`. */
export function pauseNach(l: { letzteAktivitaet: number; pause?: number }, jetzt: number): number {
  return Math.max(l.pause ?? 0, jetzt - l.letzteAktivitaet);
}
