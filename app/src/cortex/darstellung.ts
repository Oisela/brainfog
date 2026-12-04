import type { Hilfsmittel } from "../api";
import type { Bereit, Wichtigkeit } from "./befehle";

// Pure texts of "Cortex: Themen": what the numbers from the core mean, in plain words.

/** Most important first, as the list and the settings show them. */
export const STUFEN: readonly { wert: Wichtigkeit; name: string; was: string }[] = [
  { wert: "muss", name: "muss ich wirklich können", was: "ganze Kette" },
  { wert: "behalten", name: "einfach behalten", was: "nur Karten" },
  { wert: "nicht_vergessen", name: "nicht ganz vergessen", was: "selten" },
];

export function stufeName(w: Wichtigkeit): string {
  return STUFEN.find((s) => s.wert === w)!.name;
}

/** One click goes one step down, from the last back to the top. */
export function naechsteStufe(w: Wichtigkeit): Wichtigkeit {
  const i = STUFEN.findIndex((s) => s.wert === w);
  return STUFEN[(i + 1) % STUFEN.length].wert;
}

/** 0.85 → "0,85". */
export function rateText(r: number): string {
  return r.toFixed(2).replace(".", ",");
}

/** The field of a rate: "0,85" or "0.85"; its range is checked by the core. */
export function rateAusEingabe(text: string): { rate: number } | { fehler: string } {
  const t = text.trim().replace(",", ".");
  if (!/^\d*\.?\d+$/.test(t)) return { fehler: "Eine Zahl, zum Beispiel 0,85." };
  return { rate: Number(t) };
}

/** "Formelblatt erlaubt" is the aid mode `gestellt` or `eigene` (docs/format/karten.md). */
export function formelblattErlaubt(h: Hilfsmittel | null | undefined): boolean {
  return h?.modus === "gestellt" || h?.modus === "eigene";
}

export function tageText(tage: number | null): string | null {
  if (tage === null) return null;
  if (tage < 0) return "Prüfung vorbei";
  if (tage === 0) return "Prüfung heute";
  return tage === 1 ? "Prüfung morgen" : `Prüfung in ${tage} Tagen`;
}

/** The sentence beside the ring; counts, no estimate. */
export function bereitText(b: Bereit): string {
  if (b.muss === 0) return "Noch kein Thema auf „muss ich wirklich können“.";
  const satz = `${b.bereit} von ${b.muss} wichtigen Themen sitzen`;
  const nie = b.muss - b.gesehen;
  return nie > 0 ? `${satz}, ${nie} davon noch nie geübt.` : `${satz}.`;
}

/** Share for the ring, 0..1. */
export function bereitAnteil(b: Bereit): number {
  return b.muss === 0 ? 0 : b.bereit / b.muss;
}

/** The field of a weekday: empty means the daily limit, 0 a free day, else minutes (upper bound: the core). */
export function tagAusEingabe(text: string): { minuten: number | null } | { fehler: string } {
  const t = text.trim();
  if (t === "") return { minuten: null };
  if (!/^\d+$/.test(t)) return { fehler: "Ganze Minuten, 0 ist ein freier Tag." };
  return { minuten: Number(t) };
}

export const WOCHENTAGE = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"] as const;
