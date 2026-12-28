import { lies, schreib } from "../einstellungen/speicher";

/**
 * How much the coach does (feature 2 and 4); "Aus" shows no marks and asks no AI. "Schnell"
 * (SW2): like "Sätze", and the coach puts its solutions in itself.
 */
export type Stufe = "aus" | "woerter" | "saetze" | "schnell";

/** How thoroughly the coach's AI checks text: model choice and reasoning effort (#3020). */
export type CoachQualitaet = "sanft" | "ausgewogen" | "gruendlich";

/** The stages a text may open with: "Schnell" never, it is switched on on purpose (SW2). */
export const STUFEN: readonly { id: Stufe; titel: string }[] = [
  { id: "aus", titel: "Aus" },
  { id: "woerter", titel: "Wörter" },
  { id: "saetze", titel: "Sätze" },
];

/** The stages of the coach line. */
export const COACH_STUFEN: readonly { id: Stufe; titel: string }[] = [...STUFEN, { id: "schnell", titel: "Schnell" }];

/** The thoroughness options for the coach's AI calls (backward-compatible default: "sanft"). */
export const COACH_QUALITAETEN: readonly { id: CoachQualitaet; titel: string; hilfe: string }[] = [
  { id: "sanft", titel: "Sanft", hilfe: "Schnelles Modell, geringer Aufwand." },
  { id: "ausgewogen", titel: "Ausgewogen", hilfe: "Normales Modell, mittlerer Aufwand." },
  { id: "gruendlich", titel: "Gründlich", hilfe: "Normales Modell, hoher Aufwand." },
];

/** Whether the coach checks sentences: in "Sätze" and in "Schnell". */
export const mitSaetzen = (s: Stufe) => s === "saetze" || s === "schnell";

const STUFE_KEY = "lern.schreiben.stufe";
const QUALITAET_KEY = "lern.schreiben.qualitaet";
const EINSTELLUNG_EVENT = "lern:schreiben-einstellung";

function meldeAenderung(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EINSTELLUNG_EVENT));
}

/** Notifies open coach menus and settings when the default stage or quality changes. */
export function abonniereCoachEinstellung(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(EINSTELLUNG_EVENT, fn);
  return () => window.removeEventListener(EINSTELLUNG_EVENT, fn);
}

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
  meldeAenderung();
}

/** Explicitly stored coach thoroughness, or `undefined` when unset/unknown so each command keeps its own default. */
export function gesetzteCoachQualitaet(): CoachQualitaet | undefined {
  const q = lies(QUALITAET_KEY);
  return COACH_QUALITAETEN.some((x) => x.id === q) ? (q as CoachQualitaet) : undefined;
}

/** The coach thoroughness stored per device; falls back to "sanft" if unset or unknown. */
export function coachQualitaet(): CoachQualitaet {
  return gesetzteCoachQualitaet() ?? "sanft";
}

export function merkeCoachQualitaet(q: CoachQualitaet): void {
  schreib(QUALITAET_KEY, q);
  meldeAenderung();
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
