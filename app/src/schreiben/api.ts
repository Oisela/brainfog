import { invoke } from "@tauri-apps/api/core";
import type { SchreibZaehlung } from "../../../typen/SchreibZaehlung";
import type { SchreibMarke } from "../../../typen/SchreibMarke";
import type { SchreibAnschluss } from "../../../typen/SchreibAnschluss";
import type { SchreibUeberdacht } from "../../../typen/SchreibUeberdacht";
import type { SchreibAuftrag } from "../../../typen/SchreibAuftrag";
import type { SchreibAuftragInhalt } from "../../../typen/SchreibAuftragInhalt";
import type { SchreibAuftragStand } from "../../../typen/SchreibAuftragStand";
import type { SchreibUebWort } from "../../../typen/SchreibUebWort";
import type { CoachQualitaet } from "./stufe";

export type { SchreibZaehlung };

/** Words of the text, also without the references section; counted in the core (0.8.30, K1). `latex`: only the prose of a `.tex` source counts. */
export function schreibenZaehlen(text: string, latex = false): Promise<SchreibZaehlung> {
  return invoke<SchreibZaehlung>("schreiben_zaehlen", { text, ...(latex && { latex }) });
}

export type { SchreibMarke };

/** The marks of the page, computed in the core (word list and fixed rules), and whether a word list was found. */
export interface SchreibMarken {
  marken: SchreibMarke[];
  wortliste: boolean;
  /** A list file that was there but could not be loaded, with the reason. */
  fehler: string | null;
}

/**
 * `cursor`: the word being written is not judged or marked; `null` checks everything (confirming).
 * `latex`: the core checks only the prose of a `.tex` source (L1 filter), marks land on the source.
 */
export function schreibenMarken(
  text: string,
  cursor: number | null,
  idle: boolean,
  ss: boolean,
  saetze = false,
  latex = false,
): Promise<SchreibMarken> {
  return invoke<SchreibMarken>("schreiben_marken", { text, cursor, idle, ss, saetze, ...(latex && { latex }) });
}

/** What one round of AI work did; `gefragt` 0 means nothing is left to ask. Never rejects for a missing connection: `fehler` says why. */
export interface KiStand {
  gefragt: number;
  kosten_usd: number;
  fehler: string | null;
}

/** One round: the unknown words (`woerter`) and the finished sentences (`saetze`) go to the AI, the answers are kept in the app until the next marks. */
export function schreibenKi(
  text: string,
  cursor: number | null,
  idle: boolean,
  saetze: boolean,
  woerter: boolean,
  schnell = false,
  latex = false,
  qualitaet?: CoachQualitaet,
): Promise<KiStand> {
  return invoke<KiStand>("schreiben_ki", {
    text,
    cursor,
    idle,
    saetze,
    woerter,
    schnell,
    ...(latex && { latex }),
    ...(qualitaet && qualitaet !== "sanft" && { qualitaet }),
  });
}

/** The own words of this vault, sorted. */
export function schreibenEigeneWoerter(): Promise<string[]> {
  return invoke<string[]>("schreiben_eigene_woerter");
}

/** „Das Wort stimmt“ (`an`) or taking it out of the own words again. */
export function schreibenEigenesWort(wort: string, an: boolean): Promise<void> {
  return invoke<void>("schreiben_eigenes_wort", { wort, an });
}

/** The mark the jump key selects, seen from `von`; `nochmal`: the key again without typing. */
export function schreibenSprung(marken: SchreibMarke[], von: number, nochmal: boolean): Promise<SchreibMarke | null> {
  return invoke<SchreibMarke | null>("schreiben_sprung", { marken, von, nochmal });
}

export type { SchreibUeberdacht };

/** What „Überdenken“ brought back, or why it could not (`fehler`, in one sentence for the line). */
export interface UeberdenkenStand {
  ergebnis: SchreibUeberdacht | null;
  kosten_usd: number;
  fehler: string | null;
}

/** „Überdenken“: the whole text goes to the AI, only on his click. `id` is the text. */
export function schreibenUeberdenken(id: string, text: string, qualitaet?: CoachQualitaet): Promise<UeberdenkenStand> {
  return invoke<UeberdenkenStand>("schreiben_ueberdenken", {
    id,
    text,
    ...(qualitaet && qualitaet !== "ausgewogen" && { qualitaet }),
  });
}

/** The end of a round of „Überdenken“ for the log: what he did with the remarks and moves. */
export interface UeberdachtZahlen {
  anmerkungen: number;
  vorschlaege: number;
  angenommen: number;
  abgelehnt: number;
  selbstGeloest: number;
}

export function schreibenUeberdachtLogge(id: string, z: UeberdachtZahlen): Promise<void> {
  return invoke<void>("schreiben_ueberdacht_logge", {
    id,
    anmerkungen: z.anmerkungen,
    vorschlaege: z.vorschlaege,
    angenommen: z.angenommen,
    abgelehnt: z.abgelehnt,
    selbstGeloest: z.selbstGeloest,
  });
}

export type { SchreibAnschluss };

/** After a sentence moved: which places start a sentence that leans on the one before it (the core's fixed list). */
export function schreibenAnschluss(text: string, stellen: number[]): Promise<SchreibAnschluss[]> {
  return invoke<SchreibAnschluss[]>("schreiben_anschluss", { text, stellen });
}

export type { SchreibAuftrag } from "../../../typen/SchreibAuftrag";
export type { SchreibAuftragInhalt } from "../../../typen/SchreibAuftragInhalt";
export type { SchreibAuftragStand } from "../../../typen/SchreibAuftragStand";
export type { SchreibUebWort } from "../../../typen/SchreibUebWort";

/** `dateiVault` when the text is a Markdown file of Dateien (NO10), else it is a note.
 * The assignment of a text with the count and where every point stands; `null` without one. */
export function schreibenAuftrag(text: string, dateiVault?: string): Promise<SchreibAuftragStand | null> {
  return invoke<SchreibAuftragStand | null>("schreiben_auftrag", { text, ...(dateiVault && { dateiVault }) });
}

/** `stand` is the one read before (`null` for a new assignment); a changed file is not overwritten. */
export function schreibenAuftragSpeichern(
  text: string,
  inhalt: SchreibAuftragInhalt,
  stand: string | null,
  dateiVault?: string,
): Promise<SchreibAuftrag> {
  return invoke<SchreibAuftrag>("schreiben_auftrag_speichern", { text, inhalt, stand, ...(dateiVault && { dateiVault }) });
}

/** The points and limits of the assignment of `von` become a new assignment of `zu`. */
export function schreibenAuftragUebernehmen(von: string, zu: string, dateiVault?: string): Promise<SchreibAuftrag> {
  return invoke<SchreibAuftrag>("schreiben_auftrag_uebernehmen", { von, zu, ...(dateiVault && { dateiVault }) });
}

/** The IDs of the texts that have an assignment. */
export function schreibenAuftragTexte(): Promise<string[]> {
  return invoke<string[]>("schreiben_auftrag_texte");
}

/** The points proposed from the task text; never rejects for a missing connection: `fehler` says why. */
export interface PunkteAntwort {
  punkte: string[];
  kosten_usd: number;
  fehler: string | null;
}

export function schreibenPunkteVorschlagen(aufgabe: string): Promise<PunkteAntwort> {
  return invoke<PunkteAntwort>("schreiben_punkte_vorschlagen", { aufgabe });
}

/** The words to practise, from the log: most frequent first. */
export function schreibenUeben(): Promise<SchreibUebWort[]> {
  return invoke<SchreibUebWort[]>("schreiben_ueben");
}

/** A misspelling that was repaired: it feeds the list „Üben“. */
export function schreibenFehler(
  notiz: string,
  falsch: string,
  richtig: string,
  versuche: number,
  loesungGezeigt: boolean,
  schnell = false,
): Promise<void> {
  return invoke<void>("schreiben_fehler", { notiz, falsch, richtig, versuche, loesungGezeigt, schnell });
}

/** One word asked in „Üben“ (`wort_geuebt` in the log, UI5b); the list is computed from it. */
export function schreibenGeuebt(richtig: string, gewusst: boolean): Promise<void> {
  return invoke<void>("schreiben_geuebt", { richtig, gewusst });
}

/** He switched the stage „Schnell“ on for this text (`schnell_an` in the log, SW2). */
export function schreibenSchnellAn(notiz: string): Promise<void> {
  return invoke<void>("schreiben_schnell_an", { notiz });
}


/** His Ja or Nein to a word the coach would move (`wort_vorschlag` in the log). */
export function schreibenWortVorschlag(notiz: string, wort: string, angenommen: boolean): Promise<void> {
  return invoke<void>("schreiben_wort_vorschlag", { notiz, wort, angenommen });
}
