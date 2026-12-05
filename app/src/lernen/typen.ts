/**
 * Mirrors the serde output of `lern_core::ablauf` and `lern_core::lernen`. The UI only reads
 * these; every rule behind them lives in the core. Replace with ts-rs types once they are
 * exported for these modules.
 */
import type { Stufe, Teil } from "../applet/protokoll";

export type { Stufe };

export type Phase = "bereit" | "einleitung" | "schritt" | "kernaussage" | "beendet";
export type AppletModus = "ganz" | "nur_zeichnung" | "aus_dem_kopf";
export type Tor = "keins" | "zu" | "offen";
export type FrageArt = "zahl" | "ausdruck" | "auswahl" | "selbstvergleich";
export type Bewertung = "richtig" | "falsch" | "faktor_vorzeichen" | "einheit" | "unlesbar";
export type Hilfe = "nichts" | "h_leuchten" | "haenger_zeile";
/** `lern_core::haenger::Wahl`: the options of the Haenger line. */
export type HaengerWahl = "kleiner_machen" | "parken" | "pause";
/** `lern_core::lektion::Fehlertyp`, the answers of „Woran lag's?“ (`faktor` is Faktor/Vorzeichen). */
export type Fehlertyp = "modell" | "gueltigkeit" | "konzept" | "faktor" | "einheit" | "mathe" | "lesen" | "zeit";

export interface FrageAnsicht {
  text: string;
  art: FrageArt;
  optionen: string[];
}

export interface CheckAnsicht {
  buchstabe: string;
  text: string;
  /** Mandatory now, because its error type piled up; the player highlights it. */
  pflicht: boolean;
}

export type WettStand =
  | { stand: "offen" }
  | { stand: "misst"; wahl: number }
  | { stand: "fertig"; wahl: number; gemessen: number | null; richtig: boolean | null };

export interface WettAnsicht {
  frage: string;
  /** Empty for `regel: zahl`: the learner estimates a number. */
  optionen: string[];
  stand: WettStand;
}

/** A `:::bild` of a step; both fields are null while it is covered at this level (sketch first). */
export interface BildAnsicht {
  pfad: string | null;
  text: string | null;
}

export interface SchrittAnsicht {
  id: string;
  titel: string;
  erklaerung: string | null;
  erklaerung_verfuegbar: boolean;
  frage: FrageAnsicht | null;
  tor: Tor;
  versuch_moeglich: boolean;
  ergebnis: Bewertung | null;
  meldung: string | null;
  rueckfrage: string | null;
  vergleich_offen: boolean;
  geloest: boolean;
  hinweise: string[];
  hinweis_stufen: number;
  hinweis_verfuegbar: boolean;
  loesung: string | null;
  loesung_verfuegbar: boolean;
  checks: CheckAnsicht[];
  wette: WettAnsicht | null;
  /** The step's images below the explanation, in file order. */
  bilder: BildAnsicht[];
  /** „Woran lag's?“: a wrong answer of unknown type, the solution in view. Skippable. */
  woran_frage: boolean;
  /** E.g. „Wieder Faktor/Vorzeichen – prüf beim nächsten Mal V.“ */
  fehler_satz: string | null;
}

export interface Ansicht {
  phase: Phase;
  stufe: Stufe;
  einleitung: string;
  /** `:::bild` blocks of the introduction, below its text; always open. */
  einleitung_bilder: BildAnsicht[];
  applet: AppletModus | null;
  schritte: SchrittAnsicht[];
  weiter_moeglich: boolean;
  wette_aktiv: boolean;
  eigene_kernaussage: string | null;
  kernaussage: string | null;
}

/** App -> applet message as produced by the core, `protokoll` included. */
export type KernNachricht =
  | { protokoll: number; typ: "szene"; preset?: string; parameter?: Record<string, number>; fest: string[]; nr: number }
  | { protokoll: number; typ: "preset"; name: string; nr: number }
  | { protokoll: number; typ: "sperre"; aktiv: boolean }
  | { protokoll: number; typ: "ausblenden"; teile: Teil[] };

export interface Stand {
  sitzung: string;
  lektion: string;
  titel: string;
  applet: string | null;
  ansicht: Ansicht;
  nachrichten: KernNachricht[];
  hilfe: Hilfe;
  papier: boolean;
  /** The break chosen in the Haenger line is running. */
  pause: boolean;
  /** „Kleiner machen“ would be accepted; otherwise the line shows it greyed out. */
  kleiner_moeglich: boolean;
  naechste_uhr_ms: number | null;
  wette_nr: number | null;
}

/** `lern_core::lernen::Aktion`, tagged with `art`. */
export type Aktion =
  | { art: "weiter" }
  | { art: "ueberspringen" }
  | { art: "versuch"; text: string; sicherheit?: number | null }
  | { art: "weiss_nicht" }
  | { art: "auswahl"; wahl: number[]; sicherheit?: number | null }
  | { art: "selbstvergleich"; richtig: boolean }
  | { art: "hinweis" }
  | { art: "loesung" }
  | { art: "erklaerung" }
  | { art: "wetten"; wahl: number | string }
  | { art: "messwert"; name: string; wert: number; nr?: number }
  | { art: "wette_zeitlimit"; nr: number }
  | { art: "applet_fehlt" }
  | { art: "applet_neu" }
  | { art: "ende"; kernaussage: string }
  | { art: "abbruch" }
  | { art: "eingabe" }
  | { art: "denkfeld"; fokus: boolean }
  | { art: "papier"; an: boolean }
  | { art: "hintergrund"; an: boolean }
  | { art: "haenger_wahl"; wahl: HaengerWahl }
  | { art: "haenger_weg" }
  | { art: "pause_ende" }
  | { art: "uhr" }
  | { art: "fehlertyp"; typ: Fehlertyp }
  | { art: "fehlertyp_weg" };

export interface LektionKurz {
  id: string;
  titel: string;
  fach: string | null;
  /** Topic ID; "Fächer" opens the lessons of a topic through it. */
  thema: string | null;
  /** Applet key of the lesson; a topic can open its applet without the lesson. */
  applet?: string | null;
  /** `uebung` or `altaufgabe` for tasks; missing or null for a learning path. */
  rolle?: string | null;
  /** Where an imported lesson comes from; such lessons are read-only in the app. */
  herkunft?: string | null;
  dauer_min: number | null;
  /** Level from the progress log; the default choice in the picker. */
  stufe: Stufe;
  /** Touched at least once (a learning start in `sitzungen/` or a stage event), from the core. Not "finished". */
  begonnen: boolean;
  /** A learning session reached the end of the lesson, from the core. */
  abgeschlossen: boolean;
  /** Time of the latest of those events as logged; `null` if never worked on. */
  zuletzt: string | null;
}

export interface AppletDaten {
  meta: unknown;
  /** Absolute path of `applet.js` in the vault. */
  code: string;
}

/** How deep an hour goes (`lern_core::tiefe::Tiefe`): all with derivation, core ideas, or only what an exam asks. */
export type Tiefe = "voll" | "knapp" | "wichtigstes";

/** What the plan suggests for the depth, with its reason (`lern_core::tiefe::TiefeVorschlag`). */
export interface TiefeVorschlag {
  tiefe: Tiefe;
  grund: string;
}
