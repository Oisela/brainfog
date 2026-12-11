// The one drawn pointer of a board (0.8.34, E1): the tutor's mouse (`Maus` in Zeichen.tsx). An
// engine takes the lead for a moment: it names where the pointer goes, what lights up and what it
// carries, and gives it back with `null`. The pointer glides from wherever it is, never jumps.

/** A place an engine names: an element drawn inside the tile `kachel`; with `anteil` a point in it (shares from its top left). */
export type Ort = { kachel: string; el: Element; anteil?: [number, number] };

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

/** A slider an engine moves (E4): the graph tile listens and glides its value there in `ms`. */
export type ReglerZug = { kachel: string; regler: string; wert: number; ms: number };

let zug: ReglerZug | null = null;
const zugHoerer = new Set<() => void>();

export const reglerZug = {
  wert: (): ReglerZug | null => zug,
  setze(z: ReglerZug | null): void {
    zug = z;
    for (const h of zugHoerer) h();
  },
  abonniere(h: () => void): () => void {
    zugHoerer.add(h);
    return () => void zugHoerer.delete(h);
  },
};

/** Where the thumb of a range input stands for `wert`, as a share of its width. */
export const reglerAnteil = (input: HTMLInputElement, wert: number): number => {
  const von = Number(input.min), bis = Number(input.max);
  return bis > von ? Math.min(1, Math.max(0, (wert - von) / (bis - von))) : 0.5;
};

/** How long moving a slider takes, ms at tempo 1: to the thumb, take it, move it, let go. */
export const REGLER_DAUER = 2600;

/**
 * The engine "Regler" (E4): the pointer goes to the slider's thumb, takes it and moves it to
 * `wert` while the graph follows; then it lets go. Returns how to stop it early. Times in ms at
 * tempo 1, divided by `k`.
 */
export function spieleRegler(welt: Element, kachel: string, regler: string, wert: number, k: number): () => void {
  const graph = [...welt.children].find((n) => (n as HTMLElement).dataset?.id === kachel);
  const input = graph?.querySelector<HTMLInputElement>(`.brett-graph-regler input[aria-label="${CSS.escape(regler)}"]`);
  if (!input) return () => {};
  const timer: ReturnType<typeof setTimeout>[] = [];
  const nach = (w: number) => ({ kachel, el: input, anteil: [reglerAnteil(input, w), 0.5] as [number, number] });
  const leuchten = [{ kachel, el: input.closest("label") ?? input }];
  fuehrung.setze({ nach: nach(Number(input.value)), ms: 800, leuchten });
  timer.push(
    setTimeout(() => {
      reglerZug.setze({ kachel, regler, wert, ms: 1200 / k });
      fuehrung.setze({ nach: nach(wert), ms: 1200, leuchten });
    }, 1000 / k),
    setTimeout(() => fuehrung.setze(null), REGLER_DAUER / k),
  );
  let gezogen = false;
  timer.push(setTimeout(() => (gezogen = true), 1000 / k));
  // Cut off (next step, pause, board closed; E7): the slider stands where the step leaves it, at
  // once, and the pointer is given back.
  return () => {
    for (const t of timer) clearTimeout(t);
    if (!gezogen) reglerZug.setze({ kachel, regler, wert, ms: 0 });
    if (fuehrung.wert()?.nach.el === input) fuehrung.setze(null);
  };
}
