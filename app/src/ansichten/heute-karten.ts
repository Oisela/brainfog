import type { Dazugekommen, FachZeile } from "../api";

// Pure presentation and date-parsing helpers for Home and the check-out.
// What is due, done and planned lives in `lern-core`; this file only formats and arranges.

/** Exams still ahead, the nearest first, with the subject's place for its color. */
export function countdowns(faecher: readonly FachZeile[]): { fach: FachZeile; index: number }[] {
  return faecher
    .map((fach, index) => ({ fach, index }))
    .filter(({ fach }) => !fach.pausiert && fach.termin !== undefined && fach.tage_bis !== null && fach.tage_bis >= 0)
    .sort((a, b) => (a.fach.tage_bis ?? 0) - (b.fach.tage_bis ?? 0));
}

/** UTC date from ISO `YYYY-MM-DD`, so DST never shifts a calendar day. */
function parseIso(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt : null;
}

function formatIso(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function plusTage(dt: Date, tage: number): Date {
  return new Date(dt.getTime() + tage * 86_400_000);
}

const WOCHENTAGE: Record<string, number> = {
  sonntag: 0,
  montag: 1,
  dienstag: 2,
  mittwoch: 3,
  donnerstag: 4,
  freitag: 5,
  samstag: 6,
};

/**
 * Splits a dictated or typed to-do into its text and optional ISO date.
 * Only sets `bis` when the learner named a date (`bis Freitag`, `bis morgen`, `bis 5. 12.`).
 */
export function parseTodoEingabe(eingabe: string, heuteIso: string): { text: string; bis: string | null } {
  const roh = eingabe.trim();
  const basis = parseIso(heuteIso);
  if (!roh || !basis) return { text: roh, bis: null };

  const sauber = roh.replace(/[.!?]+$/, "").trim();
  const rel = /^(?:(.+?)\s+)?bis\s+(heute|morgen|übermorgen)$/i.exec(sauber);
  if (rel) {
    const wort = rel[2].toLowerCase();
    const offset = wort === "heute" ? 0 : wort === "morgen" ? 1 : 2;
    return { text: (rel[1] ?? "").trim(), bis: formatIso(plusTage(basis, offset)) };
  }

  const wt = /^(?:(.+?)\s+)?bis\s+(?:(nächsten|am)\s+)?(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)$/i.exec(sauber);
  if (wt) {
    const ziel = WOCHENTAGE[wt[3].toLowerCase()];
    const aktuell = basis.getUTCDay();
    let diff = (ziel - aktuell + 7) % 7;
    if (diff === 0 && wt[2]?.toLowerCase() === "nächsten") diff = 7;
    return { text: (wt[1] ?? "").trim(), bis: formatIso(plusTage(basis, diff)) };
  }

  const iso = /^(?:(.+?)\s+)?bis\s+(\d{4}-\d{2}-\d{2})$/i.exec(sauber);
  if (iso && parseIso(iso[2])) {
    return { text: (iso[1] ?? "").trim(), bis: iso[2] };
  }

  const de = /^(?:(.+?)\s+)?bis\s+(\d{1,2})\.\s*(\d{1,2})\.(?:\s*(\d{4}))?\.?$/i.exec(roh.replace(/[!?]+$/, "").trim());
  if (de) {
    const tag = Number(de[2]);
    const monat = Number(de[3]);
    let jahr = de[4] ? Number(de[4]) : basis.getUTCFullYear();
    let dt = parseIso(`${jahr}-${String(monat).padStart(2, "0")}-${String(tag).padStart(2, "0")}`);
    if (dt && !de[4] && dt.getTime() < basis.getTime()) {
      jahr += 1;
      dt = parseIso(`${jahr}-${String(monat).padStart(2, "0")}-${String(tag).padStart(2, "0")}`);
    }
    if (dt) return { text: (de[1] ?? "").trim(), bis: formatIso(dt) };
  }

  return { text: roh, bis: null };
}

const KURZ_TAGE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"] as const;

/** "Fr, 27. 11." */
export function todoBisText(bis: string): string {
  const dt = parseIso(bis);
  if (!dt) return bis;
  return `${KURZ_TAGE[dt.getUTCDay()]}, ${dt.getUTCDate()}. ${dt.getUTCMonth() + 1}.`;
}

/** "2 Vorschläge warten" on Home; `null` when none wait. */
export function vorschlaegeText(anzahl: number): string | null {
  if (anzahl <= 0) return null;
  return anzahl === 1 ? "1 Vorschlag wartet" : `${anzahl} Vorschläge warten`;
}

export type DazugekommenFarbe = "allein" | "formel" | "aufgabe" | "skript";

export interface DazugekommenEintrag {
  anzahl: number;
  text: string;
  farbe: DazugekommenFarbe;
}

/**
 * Accomplishments of today for the evening check-out (0.8.7, A3): only positive counts,
 * never undone items, minutes, points or streaks.
 */
export function dazugekommenEintraege(d: Dazugekommen): DazugekommenEintrag[] {
  const liste: DazugekommenEintrag[] = [];
  if (d.anfaenge_allein > 0) {
    liste.push({
      anzahl: d.anfaenge_allein,
      text: d.anfaenge_allein === 1 ? "Anfang allein" : "Anfänge allein",
      farbe: "allein",
    });
  }
  if (d.durchgerechnet_allein > 0) {
    liste.push({
      anzahl: d.durchgerechnet_allein,
      text: d.durchgerechnet_allein === 1 ? "Aufgabe durchgerechnet" : "Aufgaben durchgerechnet",
      farbe: "allein",
    });
  }
  if (d.karten > 0) {
    liste.push({
      anzahl: d.karten,
      text: d.karten === 1 ? "Karte" : "Karten",
      farbe: "formel",
    });
  }
  if (d.themen_neu > 0) {
    liste.push({
      anzahl: d.themen_neu,
      text: d.themen_neu === 1 ? "Thema neu" : "Themen neu",
      farbe: "aufgabe",
    });
  }
  if (d.lektionen_fertig > 0) {
    liste.push({
      anzahl: d.lektionen_fertig,
      text: d.lektionen_fertig === 1 ? "Lektion fertig" : "Lektionen fertig",
      farbe: "skript",
    });
  }
  return liste;
}
