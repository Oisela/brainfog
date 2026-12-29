import type { Block } from "../../../typen/Block";
import type { BrettStand } from "../../../typen/BrettStand";

/**
 * Mitspielen (0.8, S5): what of a block the tutor still writes can play already, checked and placed
 * by the core like the real call but written nowhere (`brett_vorschau`). The board plays it until the
 * real block has come and this one played its steps; the real one goes on after them.
 */
export type Vorschau = { stand: BrettStand; block: Block };

let jetzt: Vorschau | null = null;
const hoerer = new Set<() => void>();

export const vorschau = {
  zustand: (): Vorschau | null => jetzt,
  abonniere(fn: () => void): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  setze(v: Vorschau | null): void {
    if (v === jetzt) return;
    jetzt = v;
    for (const fn of hoerer) fn();
  },
};

/** A message of a turn's stream: its text, or a preview with an empty text. */
export function stueckOderVorschau(m: { text: string; vorschau?: Vorschau }, stueck: (text: string) => void): void {
  if (m.vorschau) vorschau.setze(m.vorschau);
  else if (m.text) stueck(m.text);
}
