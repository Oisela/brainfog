import type { Bruecke } from "./bruecke";

/*
 * The app side of a wette: measuring only. Scoring the guess (ranges, tolerances) is learning
 * logic and lives in the core (lesson flow, T1 in ablauf.rs); the app hands it the
 * measured value or null and never decides right or wrong itself.
 */

/** After this time without a measurement the wette is not scored (docs/FORMAT.md, "Messung"). */
export const MESSUNG_TIMEOUT_MS = 5000;

export interface MessOptionen {
  timeoutMs?: number;
}

/**
 * The second half of the wette flow: apply the `preset` of the wette with a fresh `nr`, lift
 * the lock, and wait for the first `wert` of the measured quantity that carries that `nr`.
 * Values sent before the switch carry an older `nr` (or none) and are ignored. Resolves with
 * `null` on timeout. The lock is lifted right after the preset (as in the spec) and once more
 * on timeout, so a silent applet can never stay locked.
 */
export function messeWette(
  bruecke: Bruecke,
  messgroesse: string,
  preset: string,
  { timeoutMs = MESSUNG_TIMEOUT_MS }: MessOptionen = {},
): Promise<number | null> {
  return new Promise((resolve) => {
    const nr = bruecke.reserviereNr();
    const fertig = (wert: number | null) => {
      clearTimeout(timer);
      abbestellen();
      resolve(wert);
    };
    const abbestellen = bruecke.abonniere((n) => {
      if (n.typ === "wert" && n.name === messgroesse && n.nr === nr) fertig(n.wert);
    });
    const timer = setTimeout(() => {
      bruecke.sperre(false);
      fertig(null);
    }, timeoutMs);
    bruecke.preset(preset, nr);
    bruecke.sperre(false);
  });
}
