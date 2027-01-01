import type { FachZeile, NotizZeile, ThemaZeile } from "../api";
import { themaNummer } from "../ansichten/faecher-darstellung";
import { appLocale, leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { enthaelt, normalisiere } from "../lernen/liste";

export interface ThemaGruppe {
  /** `null` for notes of the subject without a topic. */
  id: string | null;
  titel: string;
  notizen: NotizZeile[];
}

export interface FachGruppe {
  id: string;
  titel: string;
  themen: ThemaGruppe[];
}

export interface Gliederung {
  /** Spoken thoughts, all of them, newest first: the one place they are collected in. */
  gedanken: NotizZeile[];
  faecher: FachGruppe[];
  /** Notes without a subject and topic the vault still knows. */
  frei: NotizZeile[];
}

/** Newest first: the page last written is the one usually wanted. */
export function neuesteZuerst(a: NotizZeile, b: NotizZeile): number {
  return (b.geaendert ?? "").localeCompare(a.geaendert ?? "") || a.titel.localeCompare(b.titel, appLocale());
}

/** When it was spoken, not when the file moved last: a sync touches every file. */
function juengsterGedanke(a: NotizZeile, b: NotizZeile): number {
  return (b.erstellt ?? b.geaendert ?? "").localeCompare(a.erstellt ?? a.geaendert ?? "");
}

export function themaTitel(t: Pick<ThemaZeile, "titel" | "nr" | "kapitel">): string {
  return `${themaNummer(t)} ${t.titel}`.trim();
}

/**
 * University subjects first, then the fields (`gebiet`, no exam at all). Within each part the
 * order of the overview stays.
 */
export function uniZuerst<T extends Pick<FachZeile, "gebiet">>(faecher: readonly T[]): T[] {
  return [...faecher.filter((f) => !f.gebiet), ...faecher.filter((f) => f.gebiet)];
}

/**
 * University subjects first, topics in the order of the subject, only those with notes. A note
 * needs neither an exam nor a subject: what belongs nowhere is a free note. A note about several
 * topics stands at each of them. Thoughts stand together in `gedanken`, and in addition at the
 * topic they were assigned to.
 */
export function gliedere(notizen: readonly NotizZeile[], alleFaecher: readonly FachZeile[]): Gliederung {
  const faecher = uniZuerst(alleFaecher);
  const zuThema = new Map<string, { fach: string }>();
  for (const f of faecher) for (const t of f.themen) zuThema.set(t.id, { fach: f.id });
  const faecherIds = new Set(faecher.map((f) => f.id));

  const proThema = new Map<string, NotizZeile[]>();
  const ohneThema = new Map<string, NotizZeile[]>();
  const frei: NotizZeile[] = [];
  const dazu = (m: Map<string, NotizZeile[]>, key: string, n: NotizZeile) => {
    const l = m.get(key);
    if (l) l.push(n);
    else m.set(key, [n]);
  };

  for (const n of notizen) {
    const bekannt = n.themen.filter((t) => zuThema.has(t));
    if (bekannt.length > 0) for (const t of bekannt) dazu(proThema, t, n);
    else if (n.fach && faecherIds.has(n.fach)) dazu(ohneThema, n.fach, n);
    else if (!n.gedanke) frei.push(n);
  }

  const gruppen: FachGruppe[] = [];
  const ohneThemaLabel = uebersetze(leseAppSprache(), "Ohne Thema", "No topic");
  for (const f of faecher) {
    const themen: ThemaGruppe[] = [];
    for (const t of f.themen) {
      const l = proThema.get(t.id);
      if (l) themen.push({ id: t.id, titel: themaTitel(t), notizen: [...l].sort(neuesteZuerst) });
    }
    const rest = ohneThema.get(f.id);
    if (rest) themen.push({ id: null, titel: ohneThemaLabel, notizen: [...rest].sort(neuesteZuerst) });
    if (themen.length > 0) gruppen.push({ id: f.id, titel: f.kurz ?? f.titel, themen });
  }
  const gedanken = notizen.filter((n) => n.gedanke).sort(juengsterGedanke);
  return { gedanken, faecher: gruppen, frei: frei.sort(neuesteZuerst) };
}

/** Every word of the search occurs in the title or the text, case and umlauts aside. */
export function passt(n: NotizZeile, suche: string): boolean {
  const woerter = normalisiere(suche).split(/\s+/).filter(Boolean);
  if (woerter.length === 0) return true;
  const inhalt = normalisiere(`${n.titel}\n${n.text}`);
  return woerter.every((w) => enthaelt(inhalt, w));
}

/**
 * The first line of text worth showing, without Markdown marks; formulas stay as written. A
 * heading that only repeats the title says nothing.
 */
export function auszug(text: string, laenge = 120, titel = ""): string {
  const zeile = text
    .split("\n")
    .map((z) => z.replace(/^\s*(#{1,6}\s+|[-*+]\s+|>\s*|\d+\.\s+)/, "").trim())
    .find((z) => z !== "" && z !== titel.trim() && !/^(-{3,}|\*{3,}|`{3,}|~{3,}|\$\$)$/.test(z));
  if (!zeile) return "";
  const rein = zeile.replace(/\[\[[^\]|\n]+\|([^\]\n]*)\]\]/g, "$1").replace(/[*_`]/g, "");
  return rein.length > laenge ? `${rein.slice(0, laenge - 1).trimEnd()}…` : rein;
}

/** "31.10." (DE) or "Oct 31" (EN) for a date of this year, with the year otherwise; `null` without a date. */
export function datumKurz(iso: string | null, jetzt = new Date(), sprache: AppSprache = leseAppSprache()): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  if (sprache === "en") {
    const opts: Intl.DateTimeFormatOptions =
      d.getFullYear() === jetzt.getFullYear()
        ? { month: "short", day: "numeric" }
        : { month: "short", day: "numeric", year: "numeric" };
    return new Intl.DateTimeFormat(appLocale("en"), opts).format(d);
  }
  const tag = `${d.getDate()}.${d.getMonth() + 1}.`;
  return d.getFullYear() === jetzt.getFullYear() ? tag : `${tag}${d.getFullYear()}`;
}
