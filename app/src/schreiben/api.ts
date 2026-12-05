import { invoke } from "@tauri-apps/api/core";
import type { SchreibZaehlung } from "../../../typen/SchreibZaehlung";
import type { SchreibMarke } from "../../../typen/SchreibMarke";

export type { SchreibZaehlung };

/** Words of the text, also without the references section; counted in the core (0.8.30, K1). */
export function schreibenZaehlen(text: string): Promise<SchreibZaehlung> {
  return invoke<SchreibZaehlung>("schreiben_zaehlen", { text });
}

export type { SchreibMarke };

/** The marks of the page, computed in the core (word list and fixed rules), and whether a word list was found. */
export interface SchreibMarken {
  marken: SchreibMarke[];
  wortliste: boolean;
  /** A list file that was there but could not be loaded, with the reason. */
  fehler: string | null;
}

/** `cursor`: the word being written is not judged or marked; `null` checks everything (confirming). */
export function schreibenMarken(
  text: string,
  cursor: number | null,
  idle: boolean,
  ss: boolean,
  saetze = false,
): Promise<SchreibMarken> {
  return invoke<SchreibMarken>("schreiben_marken", { text, cursor, idle, ss, saetze });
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
): Promise<KiStand> {
  return invoke<KiStand>("schreiben_ki", { text, cursor, idle, saetze, woerter });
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

export type { SchreibAuftrag } from "../../../typen/SchreibAuftrag";
export type { SchreibAuftragInhalt } from "../../../typen/SchreibAuftragInhalt";
export type { SchreibAuftragStand } from "../../../typen/SchreibAuftragStand";
export type { SchreibUebWort } from "../../../typen/SchreibUebWort";
import type { SchreibAuftrag } from "../../../typen/SchreibAuftrag";
import type { SchreibAuftragInhalt } from "../../../typen/SchreibAuftragInhalt";
import type { SchreibAuftragStand } from "../../../typen/SchreibAuftragStand";
import type { SchreibUebWort } from "../../../typen/SchreibUebWort";

/** The assignment of a text with the count and where every point stands; `null` without one. */
export function schreibenAuftrag(text: string): Promise<SchreibAuftragStand | null> {
  return invoke<SchreibAuftragStand | null>("schreiben_auftrag", { text });
}

/** `stand` is the one read before (`null` for a new assignment); a changed file is not overwritten. */
export function schreibenAuftragSpeichern(
  text: string,
  inhalt: SchreibAuftragInhalt,
  stand: string | null,
): Promise<SchreibAuftrag> {
  return invoke<SchreibAuftrag>("schreiben_auftrag_speichern", { text, inhalt, stand });
}

/** The points and limits of the assignment of `von` become a new assignment of `zu`. */
export function schreibenAuftragUebernehmen(von: string, zu: string): Promise<SchreibAuftrag> {
  return invoke<SchreibAuftrag>("schreiben_auftrag_uebernehmen", { von, zu });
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
): Promise<void> {
  return invoke<void>("schreiben_fehler", { notiz, falsch, richtig, versuche, loesungGezeigt });
}
