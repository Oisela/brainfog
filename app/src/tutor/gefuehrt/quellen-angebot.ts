import type { QuelleZeile } from "../../../../typen/QuelleZeile";

/** Without a search: the PDFs changed last, after the known sources. */
export const NEUESTE = 20;
export const MAX_TREFFER = 50;

/**
 * What the choice of a source offers. A drive folder holds a thousand PDFs, so the list shows the
 * known sources and the newest PDFs (the core sends them newest first), and a search over title
 * and path reaches all others. Scans stay in: the choice does not depend on a read text.
 */
export function quellenAngebot(quellen: readonly QuelleZeile[], suche: string): QuelleZeile[] {
  const s = suche.trim().toLowerCase();
  if (s) return quellen.filter((q) => q.titel.toLowerCase().includes(s) || q.datei.toLowerCase().includes(s)).slice(0, MAX_TREFFER);
  return [...quellen.filter((q) => q.id !== null), ...quellen.filter((q) => q.id === null).slice(0, NEUESTE)];
}
