import type { BuehnenBefehl } from "../buehne/api";

type BrettBefehl = Extract<BuehnenBefehl, { art: "brett" }>;

// The board of the page "Tutor" (0.6): the stage hands over what the tutor sends, the page shows it.
// Kept outside the page, so it is still there when he comes back from another view.
let jetzt: BrettBefehl | null = null;
const lauscher = new Set<() => void>();

export const tutorBrett = {
  zustand: (): BrettBefehl | null => jetzt,
  abonniere(l: () => void) {
    lauscher.add(l);
    return () => {
      lauscher.delete(l);
    };
  },
  setze(b: BrettBefehl | null) {
    jetzt = b;
    for (const l of lauscher) l();
  },
};
