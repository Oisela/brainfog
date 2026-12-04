import type { LektionKurz, Stand, Stufe } from "./typen";

/**
 * Where a click on a topic in "Fächer" leads: the learning path of exactly that topic. Tasks
 * (`rolle` uebung or altaufgabe) belong to the topic too but are opened one by one.
 */
export function lektionenZumThema(liste: readonly LektionKurz[], thema: string, lektion?: string): LektionKurz[] {
  if (lektion) return liste.filter((l) => l.id === lektion);
  return liste.filter((l) => l.thema === thema && !l.rolle);
}

/** The state of a lesson that was started and not finished yet; `null` otherwise. */
export function laufendeLektion(stand: Stand | null): Stand | null {
  const phase = stand?.ansicht.phase;
  return stand && phase !== "bereit" && phase !== "beendet" ? stand : null;
}

const RANG: Record<Stufe, number> = { C: 0, H: 1, A: 2 };

function hoehere(a: Stufe, b: Stufe): Stufe {
  return RANG[a] >= RANG[b] ? a : b;
}

export type LernpfadSchritt =
  /** The topic has exactly one lesson: ask how to learn it (C, H or A), then start. */
  | { art: "waehle"; id: string }
  /** A card knows the level from the progress log: start at it, no choice needed. */
  | { art: "starte"; id: string; stufe: Stufe }
  /** That lesson is already running: the player shows it. */
  | { art: "laeuft" }
  /** Several lessons or none: show the filtered list. */
  | { art: "liste" };

/**
 * What "Lernen" does with a topic from "Fächer". A different running lesson is never ended
 * silently: the choice of the level says that starting ends it, and offers the way back.
 */
export function lernpfadSchritt(lektionen: readonly LektionKurz[], stand: Stand | null, stufe?: Stufe): LernpfadSchritt {
  if (lektionen.length !== 1) return { art: "liste" };
  const [l] = lektionen;
  const laufend = laufendeLektion(stand);
  if (laufend?.lektion === l.id) return { art: "laeuft" };
  // What the list says may be newer than the card; a click never goes below either.
  if (stufe && !laufend) return { art: "starte", id: l.id, stufe: hoehere(stufe, l.stufe) };
  return { art: "waehle", id: l.id };
}
