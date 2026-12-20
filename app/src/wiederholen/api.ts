import { invoke } from "@tauri-apps/api/core";
import type { BildVerdeckung } from "../../../typen/BildVerdeckung";
import type { Getippt } from "../../../typen/Getippt";
import type { KalibrierungEinordnung } from "../../../typen/KalibrierungEinordnung";
import type { KalibrierungsSpiegel } from "../../../typen/KalibrierungsSpiegel";
import type { Karte } from "../../../typen/Karte";
import type { KarteGespeichert } from "../../../typen/KarteGespeichert";
import type { KartenEntwurf } from "../../../typen/KartenEntwurf";
import type { KartenFeld } from "../../../typen/KartenFeld";
import type { KartenOption } from "../../../typen/KartenOption";
import type { KartenZeile } from "../../../typen/KartenZeile";
import type { McErgebnis } from "../../../typen/McErgebnis";
import type { Rueckseitenpunkt } from "../../../typen/Rueckseitenpunkt";
import type { SitzungsWirkung } from "../../../typen/SitzungsWirkung";
import type { VerdeckFeld } from "../../../typen/VerdeckFeld";
import type { Wiederholen } from "../../../typen/Wiederholen";

export type {
  BildVerdeckung,
  Getippt,
  KalibrierungEinordnung,
  KalibrierungsSpiegel,
  Karte,
  KarteGespeichert,
  KartenEntwurf,
  KartenFeld,
  KartenOption,
  KartenZeile,
  McErgebnis,
  Rueckseitenpunkt,
  SitzungsWirkung,
  VerdeckFeld,
  Wiederholen,
};

/** Mirrors `McAntwort` in `lern_core::karten`; `gewaehlt` are places in the card file. */
export interface McAntwort {
  stichworte: string;
  weiss_nicht: boolean;
  gewaehlt: number[];
}

/** What the view needs from the core; tests pass their own. */
export interface WiederholenApi {
  /** `nurMc`: the round on the way, only multiple choice without keywords first (PP6). */
  heute(nurMc?: boolean): Promise<Wiederholen>;
  starten(): Promise<string>;
  /** With a card when it went back to multiple choice: the round goes on with that form. */
  bewerten(sitzung: string, karte: string, note: number): Promise<Karte | null | void>;
  mc(sitzung: string, karte: string, antwort: McAntwort): Promise<McErgebnis>;
  /** A typed answer; the core compares it with the card (PP6, „Eintippen“). */
  eintippen(sitzung: string, karte: string, eingabe: string): Promise<Getippt>;
  /** „War doch richtig“ (K3): the core appends a Good after the wrong typed answer of this round. */
  eintippenKorrigieren(sitzung: string, karte: string): Promise<Getippt>;
  beenden(sitzung: string): Promise<SitzungsWirkung | null>;
  /** „Karte ist schlecht“: the card never comes again; the core writes the event. */
  schlecht(sitzung: string, karte: string): Promise<void>;
  /** "Zum Verbessern" with his sentence (0.8.20, S5): the card stays in the round. */
  markieren(sitzung: string, karte: string, grund: string): Promise<void>;
  /** What can be changed on a card, or why not. */
  entwurf(karte: string): Promise<KartenEntwurf>;
  speichern(karte: string, stand: string, felder: Record<string, string>): Promise<KarteGespeichert>;
  /** Saves or removes image occlusion masks on a card (`FL5UI`). */
  bildVerdeckungSpeichern?(
    karte: string,
    stand: string,
    bildVerdeckung: BildVerdeckung | null,
  ): Promise<KarteGespeichert>;
  /** Calibration mirror: self-graded cards vs. completed mock-exam scores (`FL5A`). */
  kalibrierung?(): Promise<KalibrierungsSpiegel>;
  /** Calm 1..=3 grade suggestion derived from checked back-side checkpoints (`FL5B`). */
  notenvorschlag?(punkte: Rueckseitenpunkt[]): Promise<number | null>;
}

/** All cards of a subject, locked ones too. Reading them frees nothing. */
export function kartenListe(fachId: string): Promise<KartenZeile[]> {
  return invoke<KartenZeile[]>("karten_liste", { fachId });
}

/** Optional subject filter when opening "Wiederholen" from a Cortex (4. 12.). */
let filterFach: string | null = null;
export const wiederholenFach = {
  lies: () => filterFach,
  setze(id: string | null) {
    filterFach = id;
  },
};

export const tauriWiederholenApi: WiederholenApi = {
  heute: (nurMc) => invoke<Wiederholen>("wiederholen_heute", { nurMc: nurMc ?? false }),
  starten: () => invoke<string>("wiederholen_starten"),
  bewerten: (sitzung, karte, note) => invoke<Karte | null>("karte_bewerten", { sitzung, karte, note }),
  mc: (sitzung, karte, antwort) => invoke<McErgebnis>("karte_mc_bewerten", { sitzung, karte, antwort }),
  eintippen: (sitzung, karte, eingabe) => invoke<Getippt>("karte_eintippen", { sitzung, karte, eingabe }),
  eintippenKorrigieren: (sitzung, karte) => invoke<Getippt>("karte_eintippen_korrigieren", { sitzung, karte }),
  beenden: (sitzung) => invoke<SitzungsWirkung | null>("wiederholen_beenden", { sitzung }),
  schlecht: (sitzung, karte) => invoke<void>("karte_schlecht", { sitzung, karte }),
  markieren: (sitzung, karte, grund) => invoke<void>("karte_markieren", { sitzung, karte, grund }),
  entwurf: (karte) => invoke<KartenEntwurf>("karte_entwurf", { karte }),
  speichern: (karte, stand, felder) => invoke<KarteGespeichert>("karte_speichern", { karte, stand, felder }),
  bildVerdeckungSpeichern: (karte, stand, bildVerdeckung) =>
    invoke<KarteGespeichert>("karte_bild_verdeckung_speichern", { karte, stand, bildVerdeckung }),
  kalibrierung: () => invoke<KalibrierungsSpiegel>("karten_kalibrierung"),
  notenvorschlag: (punkte) => invoke<number | null>("karte_notenvorschlag", { punkte }),
};
