import { invoke } from "@tauri-apps/api/core";
import { leseAppSprache, type AppSprache } from "../einstellungen/appSprache";

export type TraceKategorie = "ipc" | "llm" | "db";
export type TraceStatus = "gesendet" | "ok" | "fehler";

export interface TraceEintrag {
  seq: number;
  zeit: string;
  kategorie: TraceKategorie;
  ereignis: string;
  dauer_ms?: number;
  status: TraceStatus;
  fehlercode?: string;
}

export interface TraceStatistik {
  kapazitaet: number;
  eintraege: number;
  gesamt: number;
  verworfen: number;
  fehler: number;
}

export interface TraceSnapshot {
  statistik: TraceStatistik;
  eintraege: TraceEintrag[];
}

export interface SqliteIndexInfo {
  vorhanden: boolean;
  gueltig_header: boolean;
  schema_version?: number;
  page_size_bytes?: number;
  page_count?: number;
  datei_bytes: number;
  wal_bytes: number;
  shm_bytes: number;
  letzte_index_zeit?: string;
}

export interface SpeicherGroesse {
  bereich: string;
  bytes: number;
  dateien: number;
  gekappt: boolean;
}

export interface TabellenZaehler {
  name: string;
  bereich: string;
  anzahl: number;
  unlesbar: number;
  zuletzt?: string;
}

export interface DbSpeicherBericht {
  schreibgeschuetzt: boolean;
  vault_schema_version: number;
  index_db: SqliteIndexInfo;
  speicher: SpeicherGroesse[];
  tabellen: TabellenZaehler[];
  ki_aufrufe: number;
  ki_offen: number;
  fehler_anzahl: number;
  sync_zuletzt?: string;
  gemessen_am: string;
}

export interface FeedbackPaket {
  format_version: number;
  erstellt_am: string;
  app_version: string;
  os: string;
  arch: string;
  redaktion_aktiv: boolean;
  trace_statistik: TraceStatistik;
  trace_auszug: TraceEintrag[];
  db_speicher?: DbSpeicherBericht;
}

export function traceLesen(params?: {
  kategorie?: TraceKategorie;
  nurFehler?: boolean;
  limit?: number;
}): Promise<TraceSnapshot> {
  return invoke<TraceSnapshot>("inspektor_trace_lesen", {
    kategorie: params?.kategorie,
    nurFehler: params?.nurFehler,
    limit: params?.limit,
  });
}

export function traceLeeren(): Promise<void> {
  return invoke<void>("inspektor_trace_leeren");
}

export function dbSpeicherLesen(): Promise<DbSpeicherBericht> {
  return invoke<DbSpeicherBericht>("inspektor_db_speicher");
}

export function feedbackPaketErstellen(limit?: number): Promise<FeedbackPaket> {
  return invoke<FeedbackPaket>("inspektor_feedback_paket", { limit });
}

export function formatiereBytes(bytes: number, sprache: AppSprache = leseAppSprache()): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const dezimal = (v: number) => (sprache === "en" ? v.toFixed(1) : v.toFixed(1).replace(".", ","));
  const kb = bytes / 1024;
  if (kb < 1024) return `${dezimal(kb)} KB`;
  const mb = kb / 1024;
  return `${dezimal(mb)} MB`;
}

export function kategorieLabel(kat: TraceKategorie): string {
  switch (kat) {
    case "ipc":
      return "IPC";
    case "llm":
      return "LLM";
    case "db":
      return "DB";
  }
}

export function zeitKurz(iso: string): string {
  const m = /T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?/.exec(iso);
  if (!m) return iso;
  return m[2] ? `${m[1]}.${m[2].padEnd(3, "0")}` : m[1];
}
