import { zeitraumText } from "../tutor/gefuehrt/BudgetLink";
import type { Budgetstand, NaechstesZiel, Planlage, KalenderTermin, Wetter } from "../api";
import {
  formatiereDatum,
  formatiereUsd,
  leseAppSprache,
  pl,
  uebersetze,
  type AppSprache,
} from "../einstellungen/appSprache";

// The wording of the info field on "Heute". Everything is computed in the core; here only words.
// Being behind is one quiet phrase without a number (PLAN, "Heute").

/** How many appointments fit: the field stays a glance. */
export const MAX_TERMINE = 3;

/** "13. 11." (DE) or "Nov 13" (EN) */
export function kurzDatum(iso: string, sprache: AppSprache = leseAppSprache()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  if (sprache === "en") {
    return formatiereDatum(`${m[1]}-${m[2]}-${m[3]}`, { month: "short", day: "numeric", timeZone: "UTC" }, "en");
  }
  return `${Number(m[3])}. ${Number(m[2])}.`;
}

/** Null once the day is past: a count below zero means nothing. */
export function tageText(tage: number, sprache: AppSprache = leseAppSprache()): string | null {
  if (tage < 0) return null;
  if (tage === 0) return uebersetze(sprache, "heute", "today");
  if (tage === 1) return uebersetze(sprache, "morgen", "tomorrow");
  return uebersetze(
    sprache,
    `noch ${tage} Tage`,
    `in ${tage} ${pl(sprache, tage, "Tag", "Tage", "day", "days")}`,
  );
}

export function planText(
  lage: Planlage | null,
  start: string | null,
  sprache: AppSprache = leseAppSprache(),
): string | null {
  switch (lage) {
    case "startet":
      return start
        ? uebersetze(
            sprache,
            `Lernbeginn am ${kurzDatum(start, sprache)}`,
            `Study starts ${kurzDatum(start, sprache)}`,
          )
        : null;
    case "im_plan":
      return uebersetze(sprache, "Im Plan", "On track");
    case "hinten":
      return uebersetze(sprache, "Etwas hinter dem Plan", "Slightly behind schedule");
    case "fertig":
      return uebersetze(sprache, "Alles abgeschlossen", "All done");
    case null:
      return null;
  }
}

/** "7,42 $ von 10 $ diesen Monat" (DE) or "$7.42 of $10 this month" (EN) */
export function guthabenText(b: Budgetstand, sprache: AppSprache = leseAppSprache()): string {
  const rest = formatiereUsd(b.rest_usd, sprache);
  const budget = formatiereUsd(b.budget_usd, sprache, true);
  if (sprache === "en") {
    const zeitraum =
      b.zeitraum === "woche" ? " this week" : b.zeitraum === "monat" ? " this month" : "";
    return `${rest} of ${budget}${zeitraum}`;
  }
  return `${rest} von ${budget}${zeitraumText(b.zeitraum)}`;
}

/** "8 bis 14°" (DE) or "8 to 14°" (EN) */
export function spanneText(w: Wetter, sprache: AppSprache = leseAppSprache()): string | null {
  return w.tief !== null && w.hoch !== null
    ? uebersetze(sprache, `${w.tief} bis ${w.hoch}°`, `${w.tief} to ${w.hoch}°`)
    : null;
}

/** "12°, bewölkt, 8 bis 14°" */
export function wetterText(w: Wetter, sprache: AppSprache = leseAppSprache()): string {
  const spanne = spanneText(w, sprache);
  return `${w.grad}°, ${w.text}${spanne ? `, ${spanne}` : ""}`;
}

/** A quiet note on an older state; today's needs none. */
export function standText(tage: number, sprache: AppSprache = leseAppSprache()): string | null {
  if (tage === 0) return null;
  if (tage === 1) return uebersetze(sprache, "Stand von gestern", "As of yesterday");
  return uebersetze(
    sprache,
    `Stand von vor ${tage} Tagen`,
    `As of ${tage} ${pl(sprache, tage, "Tag", "Tage", "day", "days")} ago`,
  );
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

export function terminLage(
  termine: readonly KalenderTermin[],
  sprache: AppSprache = leseAppSprache(),
): TerminLage {
  const offen = termine.filter((t) => !t.vorbei);
  return {
    zeilen: offen.slice(0, MAX_TERMINE).map(terminText),
    weitere: Math.max(0, offen.length - MAX_TERMINE),
    leer:
      offen.length > 0
        ? null
        : termine.length > 0
          ? uebersetze(sprache, "Heute nichts mehr", "Nothing left today")
          : uebersetze(sprache, "Heute keine Termine", "No events today"),
  };
}

/** For screen readers, the scale says nothing by itself. */
export function skalaText(ziel: NaechstesZiel, sprache: AppSprache = leseAppSprache()): string {
  const prozent = Math.round((ziel.anteil ?? 0) * 100);
  const start = kurzDatum(ziel.start ?? "", sprache);
  const datum = kurzDatum(ziel.datum, sprache);
  return uebersetze(
    sprache,
    `Zeitskala von ${start} bis ${datum}: ${prozent} Prozent der Zeit sind vorbei.`,
    `Timeline from ${start} to ${datum}: ${prozent} percent of the time has passed.`,
  );
}
