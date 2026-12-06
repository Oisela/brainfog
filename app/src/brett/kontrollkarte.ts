import { useSyncExternalStore } from "react";

// KW4, point 6: a check question lies as a card beside its tile. The card gives its inside here,
// and the tutor bar puts the question it already runs (answer, tries, telling the tutor) into it,
// so one logic answers at the card instead of a second one beside it.

const plaetze = new Map<string, HTMLElement>();
const hoerer = new Set<() => void>();

export function setzePlatz(frage: string, el: HTMLElement | null): void {
  if (el) plaetze.set(frage, el);
  else plaetze.delete(frage);
  for (const fn of hoerer) fn();
}

const abonniere = (fn: () => void) => {
  hoerer.add(fn);
  return () => void hoerer.delete(fn);
};

/** The inside of the card of question `frage` on the board, `null` while none shows. */
export function useKartenPlatz(frage: string | undefined): HTMLElement | null {
  return useSyncExternalStore(abonniere, () =>
    frage ? (plaetze.get(frage) ?? null) : null,
  );
}
