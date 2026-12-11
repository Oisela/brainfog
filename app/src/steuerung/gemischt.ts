import type { SteuerZiel } from "./api";

/** Active queue when the learner starts mixed tasks via "Gemischt starten" (#1728). */
export interface GemischtLauf {
  aktuell: SteuerZiel;
  rest: readonly SteuerZiel[];
}

let lauf: GemischtLauf | null = null;
const lauscher = new Set<() => void>();

function melde() {
  for (const l of lauscher) l();
}

export const gemischtQueue = {
  zustand: (): GemischtLauf | null => lauf,
  abonniere(l: () => void) {
    lauscher.add(l);
    return () => {
      lauscher.delete(l);
    };
  },
  starte(ziele: readonly SteuerZiel[]): SteuerZiel | null {
    const [erste, ...rest] = ziele;
    if (!erste) {
      if (lauf) {
        lauf = null;
        melde();
      }
      return null;
    }
    lauf = { aktuell: erste, rest };
    melde();
    return erste;
  },
  vorruecken(): SteuerZiel | null {
    if (!lauf || lauf.rest.length === 0) {
      if (lauf) {
        lauf = null;
        melde();
      }
      return null;
    }
    const [erste, ...rest] = lauf.rest;
    lauf = { aktuell: erste, rest };
    melde();
    return erste;
  },
  leere() {
    if (!lauf) return;
    lauf = null;
    melde();
  },
};
