import type { TutorModus } from "./gefuehrt/api";

/**
 * Whether the page "Tutor" shows the guided sessions and the earlier ones (UI-G-3b). At the start it
 * shows only the start card; `/sitzung…` in Hans' bar or the link on the card opens them, with a
 * kind already chosen or (`"alle"`) without.
 */
export type Wahl = TutorModus | "alle" | null;

let wahl: Wahl = null;
const lauscher = new Set<() => void>();

export const sitzungswahl = {
  zustand: (): Wahl => wahl,
  setze(neu: Wahl) {
    wahl = neu;
    for (const l of lauscher) l();
  },
  abonniere(l: () => void) {
    lauscher.add(l);
    return () => {
      lauscher.delete(l);
    };
  },
};
