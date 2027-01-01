import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { PlanStand } from "../../../typen/PlanStand";
import type { LoesungsblattElement } from "./splitAnsicht";

export interface UnterbrettZustand {
  /** Board ID the active task sub-whiteboard belongs to (scopes per board). */
  brettId: string | null;
  /** Active task tile ID (`loesungsblatt`), or `null` when viewing the main board. */
  aufgabeId: string | null;
}

const STANDARD: UnterbrettZustand = {
  brettId: null,
  aufgabeId: null,
};

let stand: UnterbrettZustand = { ...STANDARD };
const hoerer = new Set<() => void>();

function melde() {
  for (const fn of hoerer) fn();
}

function setze(neu: UnterbrettZustand) {
  if (neu.brettId === stand.brettId && neu.aufgabeId === stand.aufgabeId) return;
  stand = neu;
  melde();
}

/** Reactive session-only store for per-task sub-whiteboards (Karte 3507). */
export const unterbrettAnsicht = {
  zustand: (): UnterbrettZustand => stand,
  abonniere: (fn: () => void) => {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  oeffne: (brettId: string, aufgabeId: string) => setze({ brettId, aufgabeId }),
  schliesse: () => setze({ ...STANDARD }),
  zuruecksetzen: () => {
    stand = { ...STANDARD };
    melde();
  },
};

export interface AufgabenUnterbrettOption {
  id: string;
  aufgabe?: string;
  titel: string;
  el: LoesungsblattElement;
}

/** Collects all task (`loesungsblatt`) tiles on the board for sub-whiteboard navigation. */
export function ermittleAufgabenKacheln(
  elemente: readonly BrettLiegend[],
  planStand: PlanStand | null,
  sprache: "de" | "en" = "de",
): AufgabenUnterbrettOption[] {
  const schrittTitelNachKachel = new Map<string, string>();
  for (const schritt of planStand?.schritte ?? []) {
    if (!schritt.titel?.trim()) continue;
    for (const id of schritt.kacheln ?? []) {
      if (!schrittTitelNachKachel.has(id)) schrittTitelNachKachel.set(id, schritt.titel.trim());
    }
  }

  const wort = sprache === "en" ? "Task" : "Aufgabe";
  const ergebnis: AufgabenUnterbrettOption[] = [];
  let nr = 0;
  for (const el of elemente) {
    if (el.art !== "loesungsblatt") continue;
    nr += 1;
    const titel =
      el.titel?.trim() ||
      schrittTitelNachKachel.get(el.id) ||
      (el.aufgabe ? `${wort} ${el.aufgabe}` : `${wort} ${nr}`);
    ergebnis.push({ id: el.id, aufgabe: el.aufgabe, titel, el });
  }
  return ergebnis;
}

/**
 * Filters displayed board elements for a focused task sub-whiteboard without mutating board data:
 * keeps the active task tile, any co-located step tiles, the pinned main-board theory tile,
 * and learner-authored annotations (`wer === "ich"`). Fails open to the main board if the task tile is absent.
 */
export function filtereUnterbrettElemente(
  elemente: readonly BrettLiegend[],
  aktivAufgabeId: string | null,
  planStand: PlanStand | null,
  angepinnteTheorieId: string | null = null,
): readonly BrettLiegend[] {
  if (!aktivAufgabeId) return elemente;
  if (!elemente.some((el) => el.id === aktivAufgabeId)) return elemente;

  const sichtbar = new Set<string>([aktivAufgabeId]);
  if (angepinnteTheorieId) sichtbar.add(angepinnteTheorieId);

  for (const schritt of planStand?.schritte ?? []) {
    if (schritt.kacheln?.includes(aktivAufgabeId)) {
      for (const id of schritt.kacheln) sichtbar.add(id);
    }
  }

  return elemente.filter((el) => {
    if (sichtbar.has(el.id)) return true;
    // Keep learner notes/strokes created on the board, never other tasks' solution sheets.
    if (el.wer === "ich" && el.art !== "loesungsblatt") return true;
    return false;
  });
}
