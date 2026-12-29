import type { Stufe, Verteilung } from "../api";
import {
  formatiereDatum,
  leseAppSprache,
  uebersetze,
  type AppSprache,
} from "../einstellungen/appSprache";

// Presentation helpers only: they turn numbers that `lern-core` already computed into
// widths and wording. No rule about stages or dates belongs here.

/** The sentence for a topic that moved up. Never "gelernt". */
export function wirkungSatz(
  titel: string,
  nach: Stufe,
  sprache: AppSprache = leseAppSprache(),
): string {
  return uebersetze(
    sprache,
    `Thema ${titel} rückt auf ${nach}`,
    `Topic ${titel} moves up to ${nach}`,
  );
}

/** Index after pressing arrow up (-1) or down (+1); stays at the ends instead of wrapping. */
export function naechsterIndex(aktuell: number, richtung: -1 | 1, anzahl: number): number {
  if (anzahl <= 0) return 0;
  return Math.min(anzahl - 1, Math.max(0, aktuell + richtung));
}

// ---- Subject cards, chapter grid and the subject view ----

/** CSS suffix of the stage mark (`mk-…`); `null` is "still open". */
export type StufenKlasse = "offen" | "c" | "h" | "av" | "a";

export function stufenKlasse(stufe: Stufe | null): StufenKlasse {
  switch (stufe) {
    case "C":
      return "c";
    case "H":
      return "h";
    case "A?":
      return "av";
    case "A":
      return "a";
    default:
      return "offen";
  }
}

/** Letter inside a stage mark; open topics show a dash, so the mark never depends on color. */
export function stufenZeichen(stufe: Stufe | null): string {
  return stufe ?? "–";
}

const STUFEN_WORTE: Record<StufenKlasse, string> = {
  offen: "noch offen",
  c: "C: einmal mit Erklärung durchgegangen",
  h: "H: mit Hilfe gelöst",
  av: "A?: allein gelöst, Belastungsprobe steht noch aus",
  a: "A: allein gelöst",
};

const STUFEN_WORTE_EN: Record<StufenKlasse, string> = {
  offen: "still open",
  c: "C: went through once with explanation",
  h: "H: solved with help",
  av: "A?: solved solo, stress test pending",
  a: "A: solved solo",
};

export function stufenWort(
  stufe: Stufe | null,
  sprache: AppSprache = leseAppSprache(),
): string {
  const klasse = stufenKlasse(stufe);
  return sprache === "en" ? STUFEN_WORTE_EN[klasse] : STUFEN_WORTE[klasse];
}

/** Minimal shape of a topic for these helpers, so tests need no full row. */
export interface ThemaKern {
  id: string;
  titel: string;
  kapitel: number | null;
  kapitel_titel: string | null;
  nr: string | null;
  stufe: Stufe | null;
}

/** "2.3" with a chapter, the plain number without one, "" with neither. */
export function themaNummer(t: Pick<ThemaKern, "kapitel" | "nr">): string {
  if (t.kapitel !== null && t.nr) return `${t.kapitel}.${t.nr}`;
  return t.nr ?? "";
}

/** Case-insensitive lookup from topic ID or title to `"<nr> <titel>"` for topic chips. */
export function themenNamen(themen: readonly Pick<ThemaKern, "id" | "titel" | "kapitel" | "nr">[]): Map<string, string> {
  const titelVon = new Map<string, string>();
  for (const t of themen) {
    const text = `${themaNummer(t)} ${t.titel}`.trim();
    titelVon.set(t.id.toLowerCase(), text);
    titelVon.set(t.titel.toLowerCase(), text);
  }
  return titelVon;
}

export interface Kapitel<T extends Pick<ThemaKern, "kapitel" | "kapitel_titel">> {
  /** Stable key for tabs: the chapter number, or "ohne". */
  schluessel: string;
  nr: number | null;
  titel: string;
  themen: T[];
}

/**
 * Topics grouped by chapter, in the order the core sorted them. The title comes from the first
 * topic that names one. Topics without a chapter number go last, as "Weitere Themen".
 */
export function kapitelVon<T extends Pick<ThemaKern, "kapitel" | "kapitel_titel">>(
  themen: readonly T[],
  sprache: AppSprache = leseAppSprache(),
): Kapitel<T>[] {
  const nachNr = new Map<number, Kapitel<T>>();
  const ohne: T[] = [];
  for (const t of themen) {
    if (t.kapitel === null) {
      ohne.push(t);
      continue;
    }
    let k = nachNr.get(t.kapitel);
    if (!k) {
      k = { schluessel: String(t.kapitel), nr: t.kapitel, titel: "", themen: [] };
      nachNr.set(t.kapitel, k);
    }
    if (!k.titel && t.kapitel_titel) k.titel = t.kapitel_titel;
    k.themen.push(t);
  }
  const liste = [...nachNr.values()].sort((a, b) => (a.nr ?? 0) - (b.nr ?? 0));
  for (const k of liste) {
    if (!k.titel) k.titel = uebersetze(sprache, `Kapitel ${k.nr}`, `Chapter ${k.nr}`);
  }
  if (ohne.length > 0) {
    liste.push({
      schluessel: "ohne",
      nr: null,
      titel:
        liste.length > 0
          ? uebersetze(sprache, "Weitere Themen", "More topics")
          : uebersetze(sprache, "Themen", "Topics"),
      themen: ohne,
    });
  }
  return liste;
}

/** Topic counts per stage, for the bar of a subject (one topic, one share). */
export interface ThemenStand {
  a: number;
  av: number;
  h: number;
  c: number;
  offen: number;
  gesamt: number;
}

export function themenStand(themen: readonly Pick<ThemaKern, "stufe">[]): ThemenStand {
  const s: ThemenStand = { a: 0, av: 0, h: 0, c: 0, offen: 0, gesamt: themen.length };
  for (const t of themen) s[stufenKlasse(t.stufe)] += 1;
  return s;
}

/**
 * The topic to learn next: the first one in chapter order that is not on A yet. One clear rule
 * instead of a guess; `null` when everything stands on A (or there is nothing).
 */
export function naechstesThema<T extends ThemaKern>(themen: readonly T[]): T | null {
  return themen.find((t) => t.stufe !== "A") ?? null;
}

const WOCHENTAGE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

/** "Fr 13. 11. 2026" (DE) or "Fri, Nov 13, 2026" (EN) from an ISO date; input as is when no date. */
export function datumText(iso: string, sprache: AppSprache = leseAppSprache()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const [, j, mo, t] = m;
  if (sprache === "en") {
    return formatiereDatum(
      `${j}-${mo}-${t}`,
      { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" },
      "en",
    );
  }
  const tag = new Date(Date.UTC(Number(j), Number(mo) - 1, Number(t))).getUTCDay();
  return `${WOCHENTAGE[tag]} ${Number(t)}. ${Number(mo)}. ${j}`;
}

/**
 * Whether a subject has any progress in the logs. Without it the app shows no stage colors at
 * all (council 29. 10.: until the E4 exam the Lernzentrale keeps the stages), so an empty log
 * never looks like "everything is open".
 */
export function hatFortschritt(
  themen: readonly { stufe: Stufe | null; verteilung: Verteilung }[],
): boolean {
  return themen.some((t) => {
    const v = t.verteilung;
    return t.stufe !== null || v.c + v.h + v.a_vorlaeufig + v.a > 0;
  });
}

/**
 * The one learning path "Heute" offers: the next topic of the subject whose exam comes first.
 * The core already sorts subjects that way (upcoming exams by date, then undated, then past),
 * so this takes the first subject that still has a topic to do.
 */
export function heutigesZiel<F extends { themen: readonly T[] }, T extends ThemaKern>(
  faecher: readonly F[],
): { fach: F; thema: T } | null {
  for (const fach of faecher) {
    const thema = naechstesThema(fach.themen);
    if (thema) return { fach, thema };
  }
  return null;
}

/**
 * Topics no past exam asked about. A sub-task names topics by ID or by title (as text, see
 * FORMAT.md `themen`), so both count; case and surrounding blanks do not matter.
 */
export function nieGefragt<T extends Pick<ThemaKern, "id" | "titel">>(
  themen: readonly T[],
  gefragt: readonly string[],
): T[] {
  const n = (x: string) => x.trim().toLowerCase();
  const menge = new Set(gefragt.map(n));
  return themen.filter((t) => !menge.has(n(t.id)) && !menge.has(n(t.titel)));
}
