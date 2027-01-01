import * as tauriCore from "@tauri-apps/api/core";
import { useEffect, useState, useSyncExternalStore } from "react";
import { nachuebungApi } from "../ansichten/Nachuebung";
import { lektionFenster } from "../brett/lektion";
import { leseAppSprache, uebersetze } from "../einstellungen/appSprache";
import { oeffneTutorLeiste } from "../tutor/anfrage";
import type { FreiKontext } from "../tutor/frei/api";
import { freiSteuerung } from "../tutor/frei/steuerung";

const invoke = tauriCore.invoke;

/** Safe Tauri runtime check that never crashes when tests mock `@tauri-apps/api/core` with only `{ invoke }`. */
export function istTauri(): boolean {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) return true;
  try {
    return typeof tauriCore.isTauri === "function" && tauriCore.isTauri();
  } catch {
    return false;
  }
}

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

export type PrueferStil = "wohlwollend" | "nachbohrend" | "streng";
export type MuendlichEingabe = "stimme" | "tippen";
export type MuendlichStand = "sitzt" | "wacklig" | "nicht";

export interface ProbeStartOptionen {
  limit_min: number | null;
  zeit_aktiv: boolean;
  schreib_modus: "app" | "papier" | null;
  zwischen_korrektur: boolean;
  brett_id: string | null;
}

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

/** Aggregated topic mastery state matching `lern-core::muendlich_auswertung::ThemenStand`. */
export type ThemenStand = "unsicher" | "offen" | "sitzt";

/** Topic summary matching `lern-core::muendlich_auswertung::ThemenAuswertung`. */
export interface ThemenAuswertung {
  thema: string;
  stand: ThemenStand;
  trefferquote?: number | null;
  versuche: number;
  letzte_abfrage?: string | null;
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

/** Rejects with a plain string, like a failed Tauri command, so callers show both the same way. */
function nurInDerApp<T>(befehl: string, args: Record<string, unknown>): Promise<T> {
  return istTauri()
    ? invoke<T>(befehl, args)
    : Promise.reject(
        uebersetze(
          leseAppSprache(),
          "Die mündliche Prüfung ist nur in der App verfügbar.",
          "The oral exam is only available in the app.",
        ),
      );
}

/** Topic states of one subject, already in the order in which to examine them. */
export function muendlichStandLaden(fach: string): Promise<ThemenAuswertung[]> {
  return nurInDerApp("muendlich_stand_laden", { fach });
}

/** Deterministic examiner prompt (`keine_hilfe=true`) for the opening question on one topic. */
export function muendlichModusPrompt(thema: string): Promise<string> {
  return nurInDerApp("muendlich_modus_prompt", { thema });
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

export function probeStartenOptionen(pruefungId: string, optionen: ProbeStartOptionen): Promise<string> {
  return invoke<string>("probe_starten_optionen", { pruefungId, optionen });
}

export function probeTutorGesperrt(): Promise<string | null> {
  return istTauri() ? invoke<string | null>("probe_tutor_gesperrt") : Promise.resolve(null);
}

/** Snapshot of an active written mock exam returned by `probe_aktive_schriftliche`. */
export interface AktiveSchriftlicheProbe {
  probe_id: string;
  pruefung_id: string;
  titel: string;
  fach_id: string | null;
  fach_name: string;
  hilfsmittel: string[];
  aufgespart: boolean;
  pausiert: boolean;
  zeit_aktiv: boolean;
  dauer_min: number;
  schreib_modus: "app" | "papier";
  zwischen_korrektur: boolean;
  teile: import("../api").Teilaufgabe[];
}

export const PROBE_FORTSETZEN_EVENT = "brainfog:probepruefung-fortsetzen";

export function probeAktiveSchriftliche(): Promise<AktiveSchriftlicheProbe | null> {
  return istTauri() ? invoke<AktiveSchriftlicheProbe | null>("probe_aktive_schriftliche") : Promise.resolve(null);
}

let aktiveProbeStand: AktiveSchriftlicheProbe | null = null;
const aktiveProbeHoerer = new Set<() => void>();

function meldeAktiveProbe() {
  for (const fn of aktiveProbeHoerer) fn();
}

export function aktuelleAktiveProbe(): AktiveSchriftlicheProbe | null {
  return aktiveProbeStand;
}

export function setzeAktiveProbe(probe: AktiveSchriftlicheProbe | null): void {
  aktiveProbeStand = probe;
  meldeAktiveProbe();
}

export function leereAktiveProbe(): void {
  setzeAktiveProbe(null);
}

export async function ladeAktiveProbe(): Promise<AktiveSchriftlicheProbe | null> {
  if (!istTauri()) return aktiveProbeStand;
  try {
    const stand = await probeAktiveSchriftliche();
    setzeAktiveProbe(stand);
    return stand;
  } catch {
    return aktiveProbeStand;
  }
}

export function fortsetzenAktiveProbe(probe?: AktiveSchriftlicheProbe | null): void {
  const ziel = probe ?? aktiveProbeStand;
  if (!ziel) return;
  window.dispatchEvent(new CustomEvent<AktiveSchriftlicheProbe>(PROBE_FORTSETZEN_EVENT, { detail: ziel }));
}

export async function abgebenAktiveProbe(probe?: AktiveSchriftlicheProbe | null): Promise<void> {
  const ziel = probe ?? aktiveProbeStand;
  if (!ziel) return;
  const { probeAbgeben } = await import("../api");
  await probeAbgeben(ziel.probe_id);
  leereAktiveProbe();
}

export function useAktiveProbe(): AktiveSchriftlicheProbe | null {
  return useSyncExternalStore(
    (cb) => {
      aktiveProbeHoerer.add(cb);
      return () => aktiveProbeHoerer.delete(cb);
    },
    () => aktiveProbeStand,
  );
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

export interface NachuebungZiel {
  thema: string;
  aufgabe?: string;
  probeId?: string | null;
  cortex?: string | null;
}

/**
 * Starts targeted follow-up practice for a weak exam topic:
 * uses the existing `tutor_nachuebung` backend command in Tauri when the part is already
 * corrected in `nachuebung_liste` and the tutor accepts it; otherwise falls back cleanly
 * to the targeted exercise window (`lektionFenster`) pre-filled with the topic.
 */
export async function starteGezielteNachuebung(ziel: NachuebungZiel): Promise<void> {
  const thema = ziel.thema.trim();
  if (!thema) return;
  if (ziel.probeId && ziel.aufgabe && istTauri()) {
    const teile = await nachuebungApi.liste(ziel.probeId).catch(() => []);
    if (teile.some((t) => t.nr === ziel.aufgabe)) {
      const kontext: FreiKontext = {
        ansicht: "pruefungen",
        fach: ziel.cortex ?? null,
        blatt: null,
        brett: null,
        datei: null,
        stift: null,
      };
      const ok = await freiSteuerung.frage(
        uebersetze(
          leseAppSprache(),
          `Gezielte Nachübung zu ${thema} (Aufgabe ${ziel.aufgabe}).`,
          `Targeted follow-up practice on ${thema} (task ${ziel.aufgabe}).`,
        ),
        kontext,
        (_f, k, stueck) => nachuebungApi.frage(ziel.probeId!, ziel.aufgabe!, k, stueck),
      );
      if (ok) {
        oeffneTutorLeiste();
        return;
      }
    }
  }
  lektionFenster.oeffne({
    uebung: true,
    cortex: ziel.cortex ?? undefined,
    was: thema,
    ...(ziel.aufgabe ? { aufgabe: ziel.aufgabe } : {}),
  });
}
