import { kapitelVon, themaNummer, type ThemaKern } from "../ansichten/faecher-darstellung";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import type { LektionKurz } from "./typen";

// The lesson list of "Lernen": lessons grouped by subject and chapter, searched and filtered.
// Presentation only; topics, chapters and their order come from the core (`faecher_uebersicht`).

/** The part of a subject the list needs. */
export interface FachKern {
  id: string;
  titel: string;
  themen: readonly ThemaKern[];
}

export interface Eintrag {
  lektion: LektionKurz;
  thema: ThemaKern | null;
  /** "2.3" from the topic, "" without one. */
  nummer: string;
  /** Subject and topic in words; only set where no chapter heading says it (`sortiere`). */
  ort?: string;
}

export interface KapitelGruppe {
  schluessel: string;
  nr: number | null;
  titel: string;
  eintraege: Eintrag[];
}

export interface FachGruppe {
  id: string;
  titel: string;
  kapitel: KapitelGruppe[];
}

/** Learning paths, tasks (`rolle` uebung or altaufgabe), old exam tasks only, or all. */
export type Art = "alle" | "pfade" | "aufgaben" | "altaufgaben";

export interface Filter {
  suche: string;
  art: Art;
  /** Hides what is done already. */
  nurOffen?: boolean;
}

/** By chapter (the order of the topics), what is not done first, or by title. */
export type Sortierung = "kapitel" | "offen" | "titel";

export function istAufgabe(l: LektionKurz): boolean {
  return !!l.rolle;
}

/** "Übung"/"Exercise", "Altaufgabe"/"Past exam task", or the role as written; nothing for a learning path. */
export function rollenWort(l: LektionKurz, sprache: AppSprache = leseAppSprache()): string | null {
  if (!l.rolle) return null;
  if (l.rolle === "uebung") return uebersetze(sprache, "Übung", "Exercise");
  if (l.rolle === "altaufgabe") return uebersetze(sprache, "Altaufgabe", "Past exam task");
  return l.rolle;
}

/** A topic's learning path first, then its tasks; otherwise the core's order (by title). */
function pfadeZuerst(a: LektionKurz, b: LektionKurz): number {
  return Number(istAufgabe(a)) - Number(istAufgabe(b));
}

/**
 * Lessons by subject and chapter, in the order of the topics. Chapters without a lesson are
 * left out. A lesson whose topic is unknown goes to "Ohne Thema" of its subject, or to
 * "Weitere Lektionen" at the end when its subject is unknown too.
 */
export function gliedere(
  liste: readonly LektionKurz[],
  faecher: readonly FachKern[],
  sprache: AppSprache = leseAppSprache(),
): FachGruppe[] {
  const zumThema = new Map<string, LektionKurz[]>();
  const bekannt = new Set<string>();
  for (const f of faecher) for (const t of f.themen) bekannt.add(t.id);
  for (const l of liste) {
    if (l.thema && bekannt.has(l.thema)) zumThema.set(l.thema, [...(zumThema.get(l.thema) ?? []), l]);
  }
  const lose = liste.filter((l) => !l.thema || !bekannt.has(l.thema));
  const faecherIds = new Set(faecher.map((f) => f.id));

  const gruppen: FachGruppe[] = [];
  for (const f of faecher) {
    const kapitel: KapitelGruppe[] = [];
    for (const k of kapitelVon(f.themen)) {
      const eintraege = k.themen.flatMap((t) =>
        [...(zumThema.get(t.id) ?? [])].sort(pfadeZuerst).map((lektion) => ({ lektion, thema: t, nummer: themaNummer(t) })),
      );
      if (eintraege.length > 0) kapitel.push({ schluessel: k.schluessel, nr: k.nr, titel: k.titel, eintraege });
    }
    const ohne = lose.filter((l) => l.fach === f.id);
    if (ohne.length > 0) kapitel.push(loseGruppe("ohne-thema", uebersetze(sprache, "Ohne Thema", "No topic"), ohne));
    if (kapitel.length > 0) gruppen.push({ id: f.id, titel: f.titel, kapitel });
  }
  const rest = lose.filter((l) => !l.fach || !faecherIds.has(l.fach));
  if (rest.length > 0) {
    const titel =
      gruppen.length > 0
        ? uebersetze(sprache, "Weitere Lektionen", "More lessons")
        : uebersetze(sprache, "Lektionen", "Lessons");
    gruppen.push({ id: "weitere", titel, kapitel: [loseGruppe("weitere", titel, rest)] });
  }
  return gruppen;
}

function loseGruppe(schluessel: string, titel: string, liste: LektionKurz[]): KapitelGruppe {
  return { schluessel, nr: null, titel, eintraege: liste.map((lektion) => ({ lektion, thema: null, nummer: "" })) };
}

/** Lower case, without accents, "ß" as "ss": "Wärme" is found with "warme". */
export function normalisiere(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/ß/g, "ss");
}

/**
 * "ae", "oe", "ue" as the bare vowel, which is what `normalisiere` leaves of an umlaut. A "ue" after
 * a, e or q is hardly ever one ("neue", "blaue", "Quelle"), except before b ("geuebt", "Waermeuebergang").
 * No lookbehind: WebKit before 16.4 cannot parse it and would fail to load the whole file.
 */
export function falte(text: string): string {
  return text.replace(/[aou]e/g, (paar, i: number) =>
    paar === "ue" && i > 0 && "aeq".includes(text[i - 1]) && text[i + 2] !== "b" ? paar : paar[0],
  );
}

/**
 * Whether a search text occurs, both already through `normalisiere`: "Übung" is found with "uebung"
 * too. The plain comparison comes first, folding alone would lose "ell" in "aktuell".
 */
export function enthaelt(text: string, suche: string): boolean {
  return text.includes(suche) || falte(text).includes(falte(suche));
}

/**
 * Whether a topic title only repeats the lesson title ("Tight Binding 1D-Kette" next to
 * "Tight Binding: 1D-Kette"): every word of it already stands in the lesson title.
 */
export function sagtNichtsNeues(thema: string, lektion: string): boolean {
  const woerter = (t: string) => normalisiere(t).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const da = new Set(woerter(lektion));
  return woerter(thema).every((w) => da.has(w));
}

/**
 * Whether an entry matches the search: every word must appear in the lesson title, the topic
 * title, the topic number or the chapter title.
 */
export function passt(e: Eintrag, kapitel: KapitelGruppe, suche: string): boolean {
  const woerter = normalisiere(suche).split(/\s+/).filter(Boolean);
  if (woerter.length === 0) return true;
  const heu = normalisiere([e.lektion.titel, e.thema?.titel ?? "", e.nummer, kapitel.titel].join(" "));
  return woerter.every((w) => enthaelt(heu, w));
}

/** The groups with only the matching entries; empty chapters and subjects disappear. */
export function filtere(gruppen: readonly FachGruppe[], filter: Filter): FachGruppe[] {
  const artPasst = (l: LektionKurz) => {
    if (filter.nurOffen && l.abgeschlossen) return false;
    switch (filter.art) {
      case "alle":
        return true;
      case "aufgaben":
        return istAufgabe(l);
      case "altaufgaben":
        return l.rolle === "altaufgabe";
      default:
        return !istAufgabe(l);
    }
  };
  return gruppen
    .map((f) => ({
      ...f,
      kapitel: f.kapitel
        .map((k) => ({ ...k, eintraege: k.eintraege.filter((e) => artPasst(e.lektion) && passt(e, k, filter.suche)) }))
        .filter((k) => k.eintraege.length > 0),
    }))
    .filter((f) => f.kapitel.length > 0);
}

/** Umlauts next to their vowel in DE, natural numeric order ("Blatt 2" before "Blatt 10"). */
const TITEL_ORDNUNG: Record<AppSprache, Intl.Collator> = {
  de: new Intl.Collator("de", { numeric: true }),
  en: new Intl.Collator("en", { numeric: true }),
};

/**
 * The filtered groups in the chosen order. Apart from "kapitel" the order runs across chapters and
 * subjects, so every entry carries its place itself. Equal entries keep the chapter order.
 */
export function sortiere(
  gruppen: FachGruppe[],
  sortierung: Sortierung,
  sprache: AppSprache = leseAppSprache(),
): FachGruppe[] {
  if (sortierung === "kapitel") return gruppen;
  const collator = TITEL_ORDNUNG[sprache];
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const alle = gruppen.flatMap((f) =>
    f.kapitel.flatMap((k) =>
      k.eintraege.map((e) => ({
        ...e,
        ort: [gruppen.length > 1 ? f.titel : "", `${e.nummer} ${e.thema?.titel ?? ""}`.trim()].filter(Boolean).join(", "),
      })),
    ),
  );
  const gruppe = (schluessel: string, titel: string, eintraege: Eintrag[]) => ({ schluessel, nr: null, titel, eintraege });
  const kapitel = (
    sortierung === "offen"
      ? [
          gruppe("offen", tr("Offen", "Open"), alle.filter((e) => !e.lektion.abgeschlossen)),
          gruppe("erledigt", tr("Erledigt", "Done"), alle.filter((e) => e.lektion.abgeschlossen)),
        ]
      : [gruppe("titel", tr("Titel A–Z", "Title A–Z"), alle.sort((a, b) => collator.compare(a.lektion.titel, b.lektion.titel)))]
  ).filter((k) => k.eintraege.length > 0);
  return kapitel.length > 0 ? [{ id: "alle", titel: tr("Alle Lektionen", "All lessons"), kapitel }] : [];
}

/** One topic inside a chapter: its learning paths first, tasks (exercises, old exams) as a group of their own. */
export interface ThemaBlock {
  /** `null` for lessons without a known topic. */
  thema: ThemaKern | null;
  nummer: string;
  pfade: Eintrag[];
  aufgaben: Eintrag[];
}

/** The entries of a chapter by topic, in the order they come (they are built topic by topic). */
export function nachThema(eintraege: readonly Eintrag[]): ThemaBlock[] {
  const bloecke: ThemaBlock[] = [];
  for (const e of eintraege) {
    const id = e.thema?.id ?? null;
    let b = bloecke.find((x) => (x.thema?.id ?? null) === id);
    if (!b) {
      b = { thema: e.thema, nummer: e.nummer, pfade: [], aufgaben: [] };
      bloecke.push(b);
    }
    (istAufgabe(e.lektion) ? b.aufgaben : b.pfade).push(e);
  }
  return bloecke;
}

/** How many of the entries a learning session has reached the end of. */
export function erledigt(eintraege: readonly Eintrag[]): number {
  return eintraege.filter((e) => e.lektion.abgeschlossen).length;
}

export function anzahl(gruppen: readonly FachGruppe[]): number {
  return gruppen.reduce((n, f) => n + f.kapitel.reduce((m, k) => m + k.eintraege.length, 0), 0);
}
