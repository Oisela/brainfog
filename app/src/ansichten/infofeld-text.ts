import { zeitraumText } from "../tutor/gefuehrt/BudgetLink";
import type { Budgetstand, NaechstesZiel, Planlage, KalenderTermin, Wetter } from "../api";

// The wording of the info field on "Heute". Everything is computed in the core; here only words.
// Being behind is one quiet phrase without a number (PLAN, "Heute").

/** How many appointments fit: the field stays a glance. */
export const MAX_TERMINE = 3;

/** "13. 11." */
export function kurzDatum(iso: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[2])}. ${Number(m[1])}.` : iso;
}

/** Null once the day is past: a count below zero means nothing. */
export function tageText(tage: number): string | null {
  if (tage < 0) return null;
  if (tage === 0) return "heute";
  if (tage === 1) return "morgen";
  return `noch ${tage} Tage`;
}

export function planText(lage: Planlage | null, start: string | null): string | null {
  switch (lage) {
    case "startet":
      return start ? `Lernbeginn am ${kurzDatum(start)}` : null;
    case "im_plan":
      return "Im Plan";
    case "hinten":
      return "Etwas hinter dem Plan";
    case "fertig":
      return "Alles abgeschlossen";
    case null:
      return null;
  }
}

function dollar(wert: number, nachkomma: number): string {
  return `${wert.toLocaleString("de-DE", { minimumFractionDigits: nachkomma, maximumFractionDigits: nachkomma })} $`;
}

/** "7,42 $ von 10 $ diesen Monat" */
export function guthabenText(b: Budgetstand): string {
  return `${dollar(b.rest_usd, 2)} von ${dollar(b.budget_usd, Number.isInteger(b.budget_usd) ? 0 : 2)}${zeitraumText(b.zeitraum)}`;
}

/** "8 bis 14°" */
export function spanneText(w: Wetter): string | null {
  return w.tief !== null && w.hoch !== null ? `${w.tief} bis ${w.hoch}°` : null;
}

/** "12°, bewölkt, 8 bis 14°" */
export function wetterText(w: Wetter): string {
  const spanne = spanneText(w);
  return `${w.grad}°, ${w.text}${spanne ? `, ${spanne}` : ""}`;
}

/** A quiet note on an older state; today's needs none. */
export function standText(tage: number): string | null {
  if (tage === 0) return null;
  if (tage === 1) return "Stand von gestern";
  return `Stand von vor ${tage} Tagen`;
}

export function terminText(t: KalenderTermin): string {
  return t.von ? `${t.von} ${t.titel}` : t.titel;
}

export interface TerminLage {
  /** The appointments still to come, at most [`MAX_TERMINE`]. */
  zeilen: string[];
  /** Further ones that do not fit. */
  weitere: number;
  /** Instead of the lines, when there is nothing to list. */
  leer: string | null;
}

export function terminLage(termine: readonly KalenderTermin[]): TerminLage {
  const offen = termine.filter((t) => !t.vorbei);
  return {
    zeilen: offen.slice(0, MAX_TERMINE).map(terminText),
    weitere: Math.max(0, offen.length - MAX_TERMINE),
    leer: offen.length > 0 ? null : termine.length > 0 ? "Heute nichts mehr" : "Heute keine Termine",
  };
}

/** For screen readers, the scale says nothing by itself. */
export function skalaText(ziel: NaechstesZiel): string {
  const prozent = Math.round((ziel.anteil ?? 0) * 100);
  return `Zeitskala von ${kurzDatum(ziel.start ?? "")} bis ${kurzDatum(ziel.datum)}: ${prozent} Prozent der Zeit sind vorbei.`;
}
