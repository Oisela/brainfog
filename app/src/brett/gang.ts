import type { KachelGang } from "../../../typen/KachelGang";

// NO8, NO8b: what the walk of fixed tiles means for the board, computed from `WegPunkt.gang`.

export type Schritt = { weg?: { hauptkachel?: string; gang?: KachelGang } };

/** The main tiles to veil: those whose thinking question is asked and not yet uncovered. */
export function verdeckte(schritte: Schritt[]): string[] {
  return schritte.flatMap((s) => (s.weg?.hauptkachel && s.weg.gang?.denkfrage && !s.weg.gang.aufgedeckt ? [s.weg.hauptkachel] : []));
}

/** Main tiles already uncovered in the lesson walk (`kachel_zeigen` or right answer). */
export function aufgedeckte(schritte: Schritt[]): Set<string> {
  return new Set(schritte.flatMap((s) => (s.weg?.hauptkachel && s.weg.gang?.aufgedeckt ? [s.weg.hauptkachel] : [])));
}

/**
 * Where the view goes after the walk changed from `vorher` to `jetzt`: a new tafel, else the tafel
 * made the tile, else a tile just uncovered, else the tile whose thinking question was just asked
 * (back from a tafel beside the tile before, Prüfer #280, Kann 3). None on the first read.
 */
export function fahrziel(vorher: Schritt[] | null, jetzt: Schritt[]): string | null {
  if (!vorher) return null;
  for (let i = jetzt.length - 1; i >= 0; i--) {
    const a = vorher[i]?.weg?.gang;
    const b = jetzt[i]?.weg?.gang;
    if (!b) continue;
    if (b.tafeln.length > (a?.tafeln.length ?? 0)) return b.tafeln[b.tafeln.length - 1];
    if (b.fassung && b.fassung !== a?.fassung) return b.fassung;
    const haupt = jetzt[i].weg?.hauptkachel;
    if (haupt && ((b.aufgedeckt && !a?.aufgedeckt) || (b.denkfrage && !a?.denkfrage))) return haupt;
  }
  return null;
}

/**
 * The elements in the order the board lays them out (`entzerre`), with each tafel that became a
 * tile in the place of the tile it replaced and that one in the tafel's (Prüfer #280, Kann 2): the
 * swap moves only `x` and `y`, so a taller tafel laid later would else be pushed below the next
 * tile; in the tile's order it pushes the tiles after it instead, like the tile did.
 */
export function inTauschReihe<T extends { id: string }>(elemente: T[], schritte: Schritt[] | undefined): T[] {
  const reihe = [...elemente];
  for (const s of schritte ?? []) {
    const g = s.weg?.gang;
    const alt = g?.fruehere[g.fruehere.length - 1];
    if (!g?.fassung || !alt) continue;
    const [i, j] = [reihe.findIndex((e) => e.id === g.fassung), reihe.findIndex((e) => e.id === alt)];
    if (i >= 0 && j >= 0) [reihe[i], reihe[j]] = [reihe[j], reihe[i]];
  }
  return reihe;
}

