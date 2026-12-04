import { lies, schreib } from "../einstellungen/speicher";

/** How much the coach does (feature 2 and 4); "Aus" shows no marks and asks no AI. */
export type Stufe = "aus" | "woerter" | "saetze";

export const STUFEN: readonly { id: Stufe; titel: string }[] = [
  { id: "aus", titel: "Aus" },
  { id: "woerter", titel: "Wörter" },
  { id: "saetze", titel: "Sätze" },
];

const STUFE_KEY = "lern.schreiben.stufe";

/**
 * The stage a text opens with, set per device in Einstellungen › Schreiben; "Wörter" if unset.
 * Changing the stage in the coach line holds only for the open text.
 */
export function startStufe(): Stufe {
  const s = lies(STUFE_KEY);
  return STUFEN.some((x) => x.id === s) ? (s as Stufe) : "woerter";
}

export function merkeStartStufe(s: Stufe): void {
  schreib(STUFE_KEY, s);
}

/** The words in the coach line; with a references section also the count without it (feature 6). */
export function woerterText(z: { words: number; without_references: number } | null): string {
  if (!z) return "";
  const wort = (n: number) => `${n} ${n === 1 ? "Wort" : "Wörter"}`;
  return z.without_references === z.words
    ? wort(z.words)
    : `${wort(z.words)}, ${z.without_references} ohne Literaturverzeichnis`;
}

/** The marks in the coach line; none: nothing to say. */
export function markenText(n: number): string {
  return n === 0 ? "" : `${n} ${n === 1 ? "Marke" : "Marken"}`;
}
