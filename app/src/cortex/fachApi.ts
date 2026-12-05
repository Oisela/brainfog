import { invoke } from "@tauri-apps/api/core";
import type { BrettKopf } from "../../../typen/BrettKopf";
import type { Form } from "../../../typen/Form";
import type { Frist } from "../../../typen/Frist";
import type { KarteGespeichert } from "../../../typen/KarteGespeichert";
import type { KartenZeile } from "../../../typen/KartenZeile";
import type { LeseAbschnitt } from "../../../typen/LeseAbschnitt";
import type { Schreibweise } from "../../../typen/Schreibweise";
import type { UebungStand } from "../../../typen/UebungStand";
import type { Zweck } from "../../../typen/Zweck";
import type { ZumVerbessern } from "../../../typen/ZumVerbessern";

// Hand-mirrored from `lern_core::themenbloecke` (0.8.20, F1; no ts-rs there).
export type Kaestchen = "sitzt" | "mit_hilfe" | "diese_woche" | "offen";
export type PostenStand = "offen" | "mit_hilfe" | "allein";

export interface BlockAufgabe {
  herkunft: "lektion" | "blatt" | "altpruefung";
  titel: string;
  lektion: string | null;
  pruefung: string | null;
  nr: string | null;
  zweck: "verstehen" | "koennen";
  stand: PostenStand;
  /** A part of a sheet: explained, worked out, shown or open (0.8.21, K3); `null` otherwise. */
  uebung: UebungStand | null;
  angabe: string | null;
  seite: number | null;
}

export interface ThemenBlock {
  id: string;
  titel: string;
  kapitel: number | null;
  kapitel_titel: string | null;
  nr: string | null;
  stand: PostenStand;
  kaestchen: Kaestchen;
  aufgaben: BlockAufgabe[];
  skript: LeseAbschnitt[];
  whiteboards: BrettKopf[];
  karten: number;
}

/** The topics of a subject as blocks, with the box of each (Cortex overview and "Fach: Themen"). */
export function themenBloecke(fach: string): Promise<ThemenBlock[]> {
  return invoke<ThemenBlock[]>("themen_bloecke", { fach });
}

/** `#rrggbb`, or `null` to go back to the colour by position. */
export function fachFarbeSetzen(fach: string, farbe: string | null): Promise<void> {
  return invoke<void>("fach_farbe_setzen", { fach, farbe });
}

/** Pauses a subject (`an`) or ends its pause, from today on. */
export function fachPauseSetzen(fach: string, an: boolean): Promise<void> {
  return invoke<void>("fach_pause_setzen", { fach, an });
}

/** An archived lesson (`lern_core::archiv::ArchivZeile`, hand-mirrored, 0.8.22). */
export interface ArchivZeile {
  id: string;
  titel: string;
  thema: string | null;
  thema_titel: string | null;
}

export interface ArchivTreffer {
  id: string;
  titel: string;
}

/** The archived lessons of a subject. */
export function lektionenArchivListe(fach: string): Promise<ArchivZeile[]> {
  return invoke<ArchivZeile[]>("lektionen_archiv_liste", { fach });
}

/**
 * Archives (`an`) or restores the lessons of a topic, single lessons, or the whole subject.
 * `trocken` only returns what would change.
 */
export function lektionenArchivieren(
  fach: string,
  ziel: { thema?: string; lektionen?: string[] },
  an: boolean,
  trocken: boolean,
): Promise<ArchivTreffer[]> {
  return invoke<ArchivTreffer[]>("lektionen_archivieren", {
    fach,
    thema: ziel.thema ?? null,
    lektionen: ziel.lektionen ?? null,
    an,
    trocken,
  });
}

/** Deadlines of all subjects, or of one. */
export function fristenLaden(fach?: string): Promise<Frist[]> {
  return invoke<Frist[]>("fristen_laden", { fach: fach ?? null });
}

// Tabs "Prüfung" and "Karten" (0.8.20, S5). Hand-mirrored from `lern_core::fachformat` and
// `karten::verbessern` like the types above.

export type { Form, ZumVerbessern };
export type Entscheidung = "durcharbeiten" | "nachschlagen" | "nicht";

export interface LernmittelZeile {
  datei: string;
  titel: string;
  art: "blatt" | "altpruefung" | "datei";
  entscheidung: Entscheidung | null;
  text: string | null;
}

export interface Aufsparen {
  vorschlag: string;
  fach: string;
  pruefungen: string[];
  grund: string | null;
  quelle: string | null;
  t: string;
}

export type Sortierung = "faellig" | "thema" | "wackelig" | "neueste";

export interface ZumVerbessernSeite {
  karten: ZumVerbessern[];
  /** What the tutor gets; `null` if no marked card can be changed. */
  auftrag: string | null;
}

export interface KartenVorschlag {
  karte: string;
  felder: Record<string, string>;
  fehler: string | null;
}

export const taschenrechnerSetzen = (fachId: string, erlaubt: boolean | null) =>
  invoke<void>("taschenrechner_setzen", { fachId, erlaubt });
// Switches of 0.8.21 (A3); `null` removes the line, the core logs every change.
export const uebungZweckSetzen = (fachId: string, zweck: Zweck | null) =>
  invoke<void>("uebung_zweck_setzen", { fachId, zweck });
export const notationSetzen = (fachId: string, notation: Schreibweise | null) =>
  invoke<void>("notation_setzen", { fachId, notation });
export const blattZweckSetzen = (blatt: string, zweck: Zweck | null) =>
  invoke<void>("blatt_zweck_setzen", { blatt, zweck });
export const formSetzen = (fachId: string, form: Form) => invoke<void>("form_setzen", { fachId, form });
export const lernmittelListe = (fachId: string) => invoke<LernmittelZeile[]>("lernmittel_liste", { fachId });
export const lernmittelSetzen = (fachId: string, datei: string, entscheidung: Entscheidung, text: string | null) =>
  invoke<void>("lernmittel_setzen", { fachId, datei, entscheidung, text });
export const aufsparenOffen = (fachId: string) => invoke<Aufsparen[]>("aufsparen_offen", { fachId });
export const aufsparenEntscheiden = (vorschlag: string, uebernehmen: boolean) =>
  invoke<void>("aufsparen_entscheiden", { vorschlag, uebernehmen });

/** What the tab "Karten" needs; tests pass their own. */
export interface KartenSeiteApi {
  geordnet(fachId: string, nach: Sortierung, art: string | null): Promise<KartenZeile[]>;
  zumVerbessern(fachId: string): Promise<ZumVerbessernSeite>;
  vorschlaegeLesen(fachId: string, antwort: string): Promise<KartenVorschlag[]>;
  /** Takes `felder`, or leaves the card's mark with `null`. */
  entscheiden(karte: string, stand: string, felder: Record<string, string> | null): Promise<KarteGespeichert | null>;
}

export const tauriKartenSeiteApi: KartenSeiteApi = {
  geordnet: (fachId, nach, art) => invoke<KartenZeile[]>("karten_geordnet", { fachId, nach, art }),
  zumVerbessern: (fachId) => invoke<ZumVerbessernSeite>("karten_zum_verbessern", { fachId }),
  vorschlaegeLesen: (fachId, antwort) => invoke<KartenVorschlag[]>("karten_vorschlaege_lesen", { fachId, antwort }),
  entscheiden: (karte, stand, felder) =>
    invoke<KarteGespeichert | null>("karte_verbessern_entscheiden", { karte, stand, felder }),
};
