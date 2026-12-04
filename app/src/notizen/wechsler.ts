import type { NotizZeile } from "../api";
import { normalisiere } from "../lernen/liste";
import { neuesteZuerst } from "./liste";

/**
 * A query word counts as found when at least this share of its trigrams occurs in one word of
 * the title: the rule of the vault search (`MIN_TRIGRAM_SHARE` in `lern-core/src/index.rs`), so
 * a typo costs a few trigrams and the word is still found.
 */
const MIN_ANTEIL = 0.5;

function woerter(text: string): string[] {
  return normalisiere(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** As `padded_trigrams` in the core: two spaces before, one after, so the start weighs more. */
function trigramme(wort: string): string[] {
  const z = [...wort];
  if (z.length < 3) return [];
  const mit = [" ", " ", ...z, " "];
  const out = new Set<string>();
  for (let i = 0; i + 3 <= mit.length; i++) out.add(mit.slice(i, i + 3).join(""));
  return [...out];
}

/** Edits between two words, a swap of neighbours counting as one (optimal string alignment). */
export function abstand(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  const d = Array.from({ length: x.length + 1 }, (_, i) =>
    Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const kosten = x[i - 1] === y[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + kosten);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[x.length][y.length];
}

/**
 * A word typed with a slip: one edit from four letters on, two from eight. Trigrams miss two
 * swapped letters ("Bolch"), so the distance stands beside them. Compared with the whole word
 * and with its start as long as the query word, since the title is often typed half.
 */
function nahe(wort: string, titelWort: string): boolean {
  const n = [...wort].length;
  const erlaubt = n >= 8 ? 2 : n >= 4 ? 1 : 0;
  if (erlaubt === 0) return false;
  const anfang = [...titelWort].slice(0, n).join("");
  return abstand(wort, titelWort) <= erlaubt || abstand(wort, anfang) <= erlaubt;
}

/** How well one query word is found among the title's words: 1 for a part of a word, else by trigrams or a slip. */
function anteil(wort: string, titel: readonly string[]): number {
  if (titel.some((w) => w.includes(wort))) return 1;
  const gramme = trigramme(wort);
  let best = 0;
  for (const w of titel) {
    const gepolstert = `  ${w} `;
    if (gramme.length > 0) best = Math.max(best, gramme.filter((g) => gepolstert.includes(g)).length / gramme.length);
    if (nahe(wort, w)) best = Math.max(best, 0.75);
  }
  return best;
}

/**
 * Rank of a title for the quick switcher, smaller is better, `null` if it does not match:
 * the title starts with the query (0), a word starts with it (1), it occurs (2), every word of
 * it occurs (3), every word is found despite a typo (4, then by how well).
 */
export function rang(titel: string, suche: string): number | null {
  const t = normalisiere(titel);
  const s = normalisiere(suche.trim());
  if (s === "") return 0;
  const i = t.indexOf(s);
  if (i === 0) return 0;
  if (i > 0) return /[\s\-(/]/.test(t[i - 1]) ? 1 : 2;
  const gesucht = woerter(suche);
  const da = woerter(titel);
  if (gesucht.length === 0) return null;
  if (gesucht.every((w) => da.some((d) => d.includes(w)))) return 3;
  const anteile = gesucht.map((w) => anteil(w, da));
  if (anteile.some((a) => a < MIN_ANTEIL)) return null;
  return 5 - anteile.reduce((a, b) => a + b, 0) / anteile.length;
}

/** The notes for what was typed, best first; without a query the last ones written. */
export function treffer(notizen: readonly NotizZeile[], suche: string, max = 30): NotizZeile[] {
  if (suche.trim() === "") return [...notizen].sort(neuesteZuerst).slice(0, max);
  const mit: { n: NotizZeile; r: number }[] = [];
  for (const n of notizen) {
    const r = rang(n.titel || "Ohne Titel", suche);
    if (r !== null) mit.push({ n, r });
  }
  return mit
    .sort((a, b) => a.r - b.r || neuesteZuerst(a.n, b.n))
    .slice(0, max)
    .map((x) => x.n);
}
