import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";

/**
 * The status line of a running preparation (T6j): what it does now, how long the model has been
 * quiet, and from when that counts as stuck. Pure, so the thresholds are tested without a window.
 */

/** Below this a quiet model is normal: thinking and tool calls take that long (LV1982). */
export const HAENGT_AB_S = 180;

/** Silence timeout of the theory step, mirrors `THEORIE_FRISTEN.stille` in `tutor_uebung.rs` (#2708). */
export const THEORIE_STILLE_AB_S = 120;

/** Total timeout of the theory step in minutes, mirrors `THEORIE_FRISTEN.gesamt` in `tutor_uebung.rs` (#2708). */
export const THEORIE_GESAMT_AB_MIN = 8;

/**
 * Seconds of silence from which the window warns: 180 s, or twice the longest pause this run already
 * had and came back from, so a slow model that keeps answering is not called stuck.
 */
export function haengtAb(laengstePauseMs: number): number {
  return Math.max(HAENGT_AB_S, Math.ceil((2 * laengstePauseMs) / 1000));
}

/** „Claude Opus 5.5 · Claude-Abo“ → „Claude Opus 5.5“; unknown: „das Modell“ / „the model“. */
export function modellKurz(name: string | null | undefined, sprache: AppSprache = leseAppSprache()): string {
  return name?.split(" · ")[0].trim() || uebersetze(sprache, "das Modell", "the model");
}

/** Always one line with the step and a time, never „Anbieter“. */
export function machtGerade(
  o: {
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
    /** Optional overall backend limit in minutes (theory step, independent of token silence). */
    gesamtMin?: number;
    /** Optional next step shown after the active one. */
    danach?: string;
  },
  sprache: AppSprache = leseAppSprache(),
): string {
  const kopf =
    o.schrittNr !== undefined && o.schritteGesamt !== undefined
      ? uebersetze(sprache, `Schritt ${o.schrittNr}/${o.schritteGesamt}: ${o.was}`, `Step ${o.schrittNr}/${o.schritteGesamt}: ${o.was}`)
      : uebersetze(sprache, `macht gerade: ${o.was}`, `working on: ${o.was}`);
  const istTheorieTimeout = o.timeoutS !== undefined && o.fristArt === "timeout";
  const theorieFrist = istTheorieTimeout
    ? uebersetze(
        sprache,
        ` · Abbruch nach ${o.timeoutS} s ohne neue Kachel${o.gesamtMin !== undefined ? `, max. ${o.gesamtMin} min` : ""}`,
        ` · stops after ${o.timeoutS} s without a new tile${o.gesamtMin !== undefined ? `, max. ${o.gesamtMin} min` : ""}`,
      )
    : "";
  const hinweisFrist =
    o.timeoutS !== undefined && !istTheorieTimeout
      ? uebersetze(sprache, ` · Hinweis ab ${o.timeoutS} s`, ` · notice after ${o.timeoutS} s`)
      : "";
  const status =
    o.zeichen > 0 && o.stilleS < 2
      ? uebersetze(
          sprache,
          `${o.modell} schreibt (${o.zeichen} Zeichen)${theorieFrist}`,
          `${o.modell} writing (${o.zeichen} chars)${theorieFrist}`,
        )
      : o.timeoutS !== undefined
        ? uebersetze(
            sprache,
            `${o.stilleS} s${hinweisFrist || theorieFrist} · wartet auf ${o.modell}`,
            `${o.stilleS} s${hinweisFrist || theorieFrist} · waiting for ${o.modell}`,
          )
        : uebersetze(
            sprache,
            `wartet seit ${o.stilleS} s auf ${o.modell}`,
            `waiting ${o.stilleS} s for ${o.modell}`,
          );
  const weiter = o.danach ? uebersetze(sprache, ` · danach: ${o.danach}`, ` · next: ${o.danach}`) : "";
  return `${kopf} · ${status}${weiter}`;
}

/** The longest pause so far, updated when something arrives at `jetzt`. */
export function pauseNach(l: { letzteAktivitaet: number; pause?: number }, jetzt: number): number {
  return Math.max(l.pause ?? 0, jetzt - l.letzteAktivitaet);
}
