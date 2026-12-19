import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { KonsensErgebnis } from "../../../typen/KonsensErgebnis";
import type { RubrikErgebnis } from "../../../typen/RubrikErgebnis";
import type { RubrikPunkt } from "../../../typen/RubrikPunkt";
import type { RubrikUrteil } from "../../../typen/RubrikUrteil";
export type { KonsensErgebnis, RubrikErgebnis, RubrikPunkt, RubrikUrteil };

export interface ImportAufgabe {
  nr: string;
  titel: string;
  punkte: number;
  thema: string | null;
  pdf_seite: number | null;
  text: string | null;
}

export interface ImportEntwurf {
  fach: string;
  titel: string;
  datum: string | null;
  pruefer: string | null;
  dauer_min: number | null;
  hilfsmittel: string[];
  pdf_pfad: string | null;
  aufgespart: boolean;
  aufgaben: ImportAufgabe[];
}

export interface ImportErgebnis {
  id: string;
  pfad: string;
  pruefung: { id: string; unberuehrt: boolean };
}

export interface AusblickLuecke {
  thema: string;
  titel: string;
  einordnung: "oft" | "gelegentlich" | "selten" | "nie";
  pruefungen: number;
  punkte: number;
  uebungen: number;
  zuletzt: string | null;
  koennen: "kaum" | "wackelig" | "sitzt" | null;
  gewissheit: "unbekannt" | "unsicher" | "sicher";
  knoten: number;
  kaum: number;
  wackelig: number;
  sitzt: number;
  belege_allein: number;
  belege_gesamt: number;
  top_hebel: boolean;
}

export type PrueferStil = "wohlwollend" | "realistisch" | "streng";
export type MuendlichEingabe = "stimme" | "tippen";
export type MuendlichStand = "sitzt" | "wacklig" | "nicht";

export interface MuendlichKonfig {
  fach: string;
  themen: string[];
  dauer_min: number | null;
  stil: PrueferStil;
  eingabe: MuendlichEingabe;
  mit_whiteboard: boolean;
  blindes_los: boolean;
}

export interface ThemaBewertung {
  thema: string;
  stand: MuendlichStand;
  grund: string;
  muster_antwort: string | null;
}

export interface MuendlichFrage {
  nr: number;
  thema: string;
  frage: string;
  nachfragen: string[];
  abgebrochen: boolean;
}

export interface MuendlichProtokoll {
  id: string;
  fach: string;
  gestartet_am: string | null;
  abgeschlossen_am: string | null;
  themen: string[];
  dauer_min: number | null;
  stil: PrueferStil | null;
  eingabe: MuendlichEingabe | null;
  fragen: MuendlichFrage[];
  haenger: string[];
  dauer_s: number | null;
  bewertungen: ThemaBewertung[];
  fazit: string | null;
}

export interface MuendlichNachricht {
  rolle: "nutzer" | "pruefer";
  text: string;
}

export interface ProbeEntwurf {
  probe_id: string;
  antworten: Record<string, string>;
  flaggen: string[];
  fertig: string[];
  gespeichert_am: string;
}

export function altpruefungImportVorschau(entwurf: ImportEntwurf): Promise<ImportEntwurf> {
  return invoke<ImportEntwurf>("altpruefung_import_vorschau", { entwurf });
}

export function altpruefungImportSpeichern(entwurf: ImportEntwurf): Promise<ImportErgebnis> {
  return invoke<ImportErgebnis>("altpruefung_import_speichern", { entwurf });
}

export function ausblickMitLuecken(fachId: string): Promise<AusblickLuecke[]> {
  return invoke<AusblickLuecke[]>("ausblick_mit_luecken", { fachId });
}

export function muendlichPrompt(konfig: MuendlichKonfig): Promise<string> {
  return invoke<string>("muendlich_prompt", { konfig });
}

export function muendlichStarten(konfig: MuendlichKonfig): Promise<string> {
  return invoke<string>("muendlich_starten", { konfig });
}

export function muendlichFrageEintragen(sitzungId: string, frage: MuendlichFrage): Promise<void> {
  return invoke<void>("muendlich_frage_eintragen", { sitzungId, frage });
}

export function muendlichErgebnisEintragen(
  sitzungId: string,
  fach: string,
  dauerS: number,
  themen: ThemaBewertung[],
  fazit: string | null,
): Promise<void> {
  return invoke<void>("muendlich_ergebnis_eintragen", {
    sitzungId,
    fach,
    dauerS,
    themen,
    fazit,
  });
}

export function muendlichProtokolle(fach?: string | null): Promise<MuendlichProtokoll[]> {
  return invoke<MuendlichProtokoll[]>("muendlich_protokolle", { fach: fach ?? null });
}

export function muendlichKiZug(konfig: MuendlichKonfig, verlauf: MuendlichNachricht[]): Promise<string> {
  return invoke<string>("muendlich_ki_zug", { konfig, verlauf });
}

export function probeEntwurfSpeichern(entwurf: ProbeEntwurf): Promise<void> {
  return invoke<void>("probe_entwurf_speichern", { entwurf });
}

export function probeEntwurfLaden(probeId: string): Promise<ProbeEntwurf | null> {
  return invoke<ProbeEntwurf | null>("probe_entwurf_laden", { probeId });
}

export function probeEntwurfLoeschen(probeId: string): Promise<boolean> {
  return invoke<boolean>("probe_entwurf_loeschen", { probeId });
}

export function rubrikBewerten(
  rubrik: RubrikPunkt[],
  urteile: RubrikUrteil[],
): Promise<RubrikErgebnis> {
  return invoke<RubrikErgebnis>("rubrik_bewerten", { rubrik, urteile });
}

export function rubrikKonsens(
  rubrik: RubrikPunkt[],
  durchlaeufe: RubrikUrteil[][],
): Promise<KonsensErgebnis> {
  return invoke<KonsensErgebnis>("rubrik_konsens", { rubrik, durchlaeufe });
}

/** Shows a calm loading hint only after 200 ms so quick calls never flash (D12). */
export function useVerzoegertesLaden(laedt: boolean, verzoegerungMs = 200): boolean {
  const [zeigen, setZeigen] = useState(false);
  useEffect(() => {
    if (!laedt) {
      setZeigen(false);
      return;
    }
    const t = window.setTimeout(() => setZeigen(true), verzoegerungMs);
    return () => window.clearTimeout(t);
  }, [laedt, verzoegerungMs]);
  return zeigen;
}
