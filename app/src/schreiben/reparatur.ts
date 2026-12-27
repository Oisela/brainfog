// Jumping to a mark and writing it anew (0.8.30, feature 3): which part of the text is being
// repaired, when it is done, what stands above it. Ported from the draft's "repair" block
// (docs/entwurf/v0.8.30/schreib-coach/index.html), whose tests are mirrored in reparatur.test.ts.
// Which marks exist and which one the key jumps to is decided in the core; this only holds the
// spot he is repairing right now.

import { lies, schreib } from "../einstellungen/speicher";
import { istAltGr } from "../layout/tastatur";
import type { SchreibArt } from "../../../typen/SchreibArt";
import type { SchreibKlasse } from "../../../typen/SchreibKlasse";
import type { SchreibMarke } from "../../../typen/SchreibMarke";

/** The three kinds the page shows (the core's `Art::klasse`), each its own color and line. */
export const KLASSE: Record<SchreibArt, SchreibKlasse> = {
  wort: "falsch",
  komma: "zeichen",
  zeichen: "zeichen",
  gross: "grammatik",
  grammatik: "grammatik",
  satz: "grammatik",
  klar: "grammatik",
  anmerkung: "anmerkung",
};

/**
 * The spot runs from its start to the unchanged rest of the text (`tail`), so it grows and
 * shrinks with typing. `home`: where he was writing, the cursor goes back there.
 */
export interface Reparatur {
  start: number;
  len: number;
  tail: number;
  wrong: string;
  right: string;
  art: SchreibArt;
  frage: string;
  home: number;
  misses: number;
  /** Typed since the jump: the key then confirms instead of jumping on. */
  typed: boolean;
  /** The spot is a sentence the coach would move: Ja and Nein answer it, nothing is rewritten. */
  vorschlag?: boolean;
}

export function neueReparatur(m: SchreibMarke, home: number, textLen: number): Reparatur {
  return {
    start: m.start,
    len: m.end - m.start,
    tail: textLen - m.end,
    wrong: m.word,
    right: m.right,
    art: m.art,
    frage: m.frage,
    home,
    misses: 0,
    typed: false,
  };
}

export function stelleEnde(r: Reparatur, textLen: number): number {
  return Math.max(r.start, textLen - r.tail);
}

export function reparaturText(r: Reparatur, text: string): string {
  return text.slice(r.start, stelleEnde(r, text.length));
}

export function inReparatur(r: Reparatur, text: string, a: number, b: number): boolean {
  return a >= r.start && b <= text.length - r.tail;
}

const BESTAETIGT = [" ", "Enter", ".", ",", ";", ":", "!", "?"];

/** Spelling: space and punctuation confirm. Elsewhere they are part of the fix, only Enter. */
export function bestaetigtMit(r: Reparatur, key: string): boolean {
  return r.art === "wort" ? BESTAETIGT.includes(key) : key === "Enter";
}

/** How much the first hint at a jump says (feature 3, adjustable): only the color, rough, exact or a question. */
export type Hinweis = "aus" | "grob" | "genau" | "frage";

const GENAU: Record<SchreibArt, string> = {
  wort: "Rechtschreibung",
  komma: "Komma",
  zeichen: "Satzzeichen",
  gross: "Groß oder klein",
  grammatik: "Grammatik",
  satz: "Kein ganzer Satz",
  klar: "Klarer sagen",
  anmerkung: "Anmerkung",
};
const GROB: Record<SchreibKlasse, string> = {
  falsch: "Rechtschreibung",
  zeichen: "Satzzeichen",
  grammatik: "Grammatik",
  anmerkung: "Anmerkung",
};

/**
 * What stands above the spot. Spelling: nothing first, the solution after a miss. Punctuation and
 * grammar: a hint at once (as set), the solution after a miss. No solution known: nothing.
 */
export function hinweisFuer(r: Reparatur, stufe: Hinweis = "grob"): { text: string; frage: boolean } | null {
  // A remark of „Überdenken“ says everything at once, whatever „Hinweis beim Sprung“ is set to.
  // Only the coach's own wording (`right`) is a solution to type off, after a miss; the advice is not.
  if (r.art === "anmerkung" && (r.misses === 0 || !r.right)) return r.frage ? { text: r.frage, frage: true } : null;
  if (r.misses > 0) return r.right ? { text: r.right, frage: false } : null;
  if (r.art === "wort" || stufe === "aus") return null;
  const text = stufe === "frage" ? r.frage : stufe === "genau" ? GENAU[r.art] : GROB[KLASSE[r.art]];
  return text ? { text, frage: true } : null;
}

export function heimNach(r: Reparatur, newLen: number): number {
  return r.home >= r.start + r.len ? r.home + newLen - r.len : r.home;
}

export type Ergebnis =
  | { done: true; home: number; withHint: boolean }
  | { done: false; rep: Reparatur };

/** `ok` undefined: only typing. true/false: the confirming check found no mark / still a mark at the spot. */
export function reparaturErgebnis(r: Reparatur, typed: string, ok?: boolean): Ergebnis | null {
  if ((r.right && typed === r.right) || (ok === true && typed.trim())) {
    return { done: true, home: heimNach(r, typed.length), withHint: r.misses > 0 };
  }
  if (ok === undefined) return null;
  return { done: false, rep: { ...r, misses: r.misses + 1, typed: false } };
}

/** Done when no mark of the same kind is left at the spot. */
export function bestaetigungOk(r: Reparatur, marken: readonly SchreibMarke[], text: string): boolean {
  // A remark has no check to pass: it is solved when he wrote the spot anew.
  if (r.art === "anmerkung") {
    const neu = reparaturText(r, text);
    return neu.trim() !== "" && neu !== r.wrong;
  }
  const a = r.start;
  const b = stelleEnde(r, text.length);
  return !marken.some((m) => KLASSE[m.art] === KLASSE[r.art] && m.start < b && a < m.end);
}

// ---- settings per device, set in Einstellungen › Schreiben ----

export interface Taste {
  code: string;
  label: string;
}

/** The key left of 1; on the user's keyboard „§“. */
export const STANDARD_TASTE: Taste = { code: "Backquote", label: "§" };
const TASTE_KEY = "lern.schreiben.sprungtaste";
const HINWEIS_KEY = "lern.schreiben.hinweis";
const SS_KEY = "lern.schreiben.ss";
const WOERTER_KI_KEY = "lern.schreiben.woerter-ki";
const JA_KEY = "lern.schreiben.jataste";
const NEIN_KEY = "lern.schreiben.neintaste";

/**
 * Keys that type or move cannot jump. By the typed char too: on German and Swiss keyboards ü, ö,
 * ä, ß, the period and the comma have codes like `BracketLeft` or `Period`. § (the default), ^, <,
 * # and the F keys stay allowed.
 */
export function tasteErlaubt(code: string, key = ""): boolean {
  return (
    !!code &&
    !/^(Tab|Enter|NumpadEnter|Space|Backspace|Escape|Arrow\w+|Key[A-Z]|Digit\d|Numpad\d|Shift\w*|Control\w*|Alt\w*|Meta\w*)$/.test(code) &&
    !/^[\p{L}\p{N}.,;:!?'"()\-]$/u.test(key)
  );
}

/** Avoid storing literal "Dead" on DE/AT layouts where Backquote is the dead circumflex key. */
export function normalisiereTasteLabel(code: string, label: string): string {
  if (label === "Dead") return code === "Backquote" ? "^" : code;
  return label;
}

export function sprungTaste(): Taste {
  try {
    const t = JSON.parse(lies(TASTE_KEY) ?? "null") as Taste | null;
    if (t && typeof t.code === "string" && typeof t.label === "string" && tasteErlaubt(t.code, t.label)) {
      return { code: t.code, label: normalisiereTasteLabel(t.code, t.label) };
    }
  } catch {
    // A broken entry is the default.
  }
  return STANDARD_TASTE;
}

export function merkeSprungTaste(t: Taste): void {
  schreib(TASTE_KEY, JSON.stringify(t));
}

const HINWEISE: readonly Hinweis[] = ["aus", "grob", "genau", "frage"];

export function hinweisStufe(): Hinweis {
  const h = lies(HINWEIS_KEY);
  return HINWEISE.includes(h as Hinweis) ? (h as Hinweis) : "grob";
}

export function merkeHinweisStufe(h: Hinweis): void {
  schreib(HINWEIS_KEY, h);
}

/** ß is the default; ss for Swiss spelling. */
export function schweizerSs(): boolean {
  return lies(SS_KEY) === "ja";
}

export function merkeSchweizerSs(an: boolean): void {
  schreib(SS_KEY, an ? "ja" : "nein");
}

/** Whether unknown words may go to the AI (costs a little); on unless switched off. */
export function woerterKi(): boolean {
  return lies(WOERTER_KI_KEY) !== "nein";
}

export function merkeWoerterKi(an: boolean): void {
  schreib(WOERTER_KI_KEY, an ? "ja" : "nein");
}

/** Yes and no when moving a sentence (A4); nothing in the editor reads them before that. */
export const STANDARD_JA: Taste = { code: "Space", label: "Leertaste" };
export const STANDARD_NEIN: Taste = { code: "Escape", label: "Esc" };

function lieseTaste(key: string, standard: Taste): Taste {
  try {
    const t = JSON.parse(lies(key) ?? "null") as Taste | null;
    if (t && typeof t.code === "string" && typeof t.label === "string" && tasteErlaubt(t.code, t.label)) {
      return { code: t.code, label: normalisiereTasteLabel(t.code, t.label) };
    }
  } catch {
    // A broken entry is the default.
  }
  return standard;
}

/** „Ja“ when moving a sentence. */
export function jaTaste(): Taste {
  return lieseTaste(JA_KEY, STANDARD_JA);
}

export function merkeJaTaste(t: Taste): void {
  schreib(JA_KEY, JSON.stringify(t));
}

/** „Nein“ when moving a sentence: everything stays. */
export function neinTaste(): Taste {
  return lieseTaste(NEIN_KEY, STANDARD_NEIN);
}

export function merkeNeinTaste(t: Taste): void {
  schreib(NEIN_KEY, JSON.stringify(t));
}

/** Whether a key event is the jump key. Also by the typed char: some keyboards report another code. */
export function istSprung(
  e: Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "metaKey" | "altKey"> & { getModifierState?: (keyArg: "AltGraph") => boolean },
  t: Taste,
): boolean {
  const trifft = e.code === t.code || (e.key !== "Dead" && t.label !== "Dead" && e.key === t.label);
  return trifft && !e.ctrlKey && !e.metaKey && !e.altKey && !istAltGr(e);
}
