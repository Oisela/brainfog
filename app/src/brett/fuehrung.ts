// The one drawn pointer of a board (0.8.34, E1): the tutor's mouse (`Maus` in Zeichen.tsx). An
// engine takes the lead for a moment: it names where the pointer goes, what lights up and what it
// carries, and gives it back with `null`. The pointer glides from wherever it is, never jumps.

/** A place an engine names: an element drawn inside the tile `kachel`. */
export type Ort = { kachel: string; el: Element };

export type Fuehrung = {
  /** Where the pointer's tip goes. */
  nach: Ort;
  /** How long it glides there, in ms at tempo 1. */
  ms: number;
  /** Places that light up meanwhile. */
  leuchten?: Ort[];
  /** HTML the pointer carries (a formula it drags), slightly blurred. */
  traegt?: string;
};

let jetzt: Fuehrung | null = null;
const hoerer = new Set<() => void>();

export const fuehrung = {
  wert: (): Fuehrung | null => jetzt,
  setze(f: Fuehrung | null): void {
    jetzt = f;
    for (const h of hoerer) h();
  },
  abonniere(h: () => void): () => void {
    hoerer.add(h);
    return () => void hoerer.delete(h);
  },
};
