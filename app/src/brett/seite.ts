import type { BuehnenBefehl } from "../buehne/api";

type BrettBefehl = Extract<BuehnenBefehl, { art: "brett" }>;

export interface BrettStrukturMeta {
  ablauf: "lektion" | "uebung" | "frei";
  cortex?: string | null;
  theorieZuerst?: boolean;
  kapitelIdx?: number;
  aufgabeIdx?: number;
}

// The board of the page "Tutor" (0.6): the stage hands over what the tutor sends, the page shows it.
// Kept outside the page, so it is still there when he comes back from another view.
let jetzt: BrettBefehl | null = null;
let letzteMeta: BrettStrukturMeta | null = null;
const lauscher = new Set<() => void>();

export const tutorBrett = {
  zustand: (): BrettBefehl | null => jetzt,
  meta: (): BrettStrukturMeta | null => letzteMeta,
  abonniere(l: () => void) {
    lauscher.add(l);
    return () => {
      lauscher.delete(l);
    };
  },
  setze(b: BrettBefehl | null, meta?: BrettStrukturMeta) {
    jetzt = b;
    letzteMeta = b ? (meta ?? null) : null;
    for (const l of lauscher) l();
  },
};
