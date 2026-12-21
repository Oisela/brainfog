import { invoke } from "@tauri-apps/api/core";

// The shell commands of "Cortex: Themen" and its settings (src-tauri/src/cortex.rs). Types come
// from lern-core via ts-rs (typen/), type-only imports.
import type { Behaltensraten } from "../../../typen/Behaltensraten";
import type { Bereit } from "../../../typen/Bereit";
import type { KapitelGraph } from "../../../typen/KapitelGraph";
import type { QuellenRang } from "../../../typen/QuellenRang";
import type { SitzungSteckbrief } from "../../../typen/SitzungSteckbrief";
import type { SkriptCache } from "../../../typen/SkriptCache";
import type { SkriptVorverarbeitungStatus } from "../../../typen/SkriptVorverarbeitungStatus";
import type { ThemaWichtigkeit } from "../../../typen/ThemaWichtigkeit";
import type { Wichtigkeit } from "../../../typen/Wichtigkeit";

export type {
  Behaltensraten,
  Bereit,
  KapitelGraph,
  QuellenRang,
  SitzungSteckbrief,
  SkriptCache,
  SkriptVorverarbeitungStatus,
  ThemaWichtigkeit,
  Wichtigkeit,
};

/** Mirrors `CortexThema` in src-tauri/src/cortex.rs. */
export type CortexThema = ThemaWichtigkeit & {
  /** The start of a task was found alone at least once. */
  anfang: boolean;
  /** Where it caught before: his questions on side tiles and redrawn tiles, newest first (KW8b). */
  hakte: string | null;
};

/** Mirrors `CortexThemen` in src-tauri/src/cortex.rs. */
export interface CortexThemen {
  themen: CortexThema[];
  bereit: Bereit;
  raten: Behaltensraten;
}

export function cortexThemen(fach: string): Promise<CortexThemen> {
  return invoke<CortexThemen>("cortex_themen", { fach });
}

export function wichtigkeitSetzen(thema: string, wert: Wichtigkeit | null): Promise<void> {
  return invoke<void>("wichtigkeit_setzen", { thema, wert });
}

export function behaltensratenLesen(): Promise<Behaltensraten> {
  return invoke<Behaltensraten>("behaltensraten_lesen");
}

export function behaltensratenSetzen(raten: Behaltensraten): Promise<void> {
  return invoke<void>("behaltensraten_setzen", { raten });
}

/** The own limit of each weekday, Monday first; `null` falls back to the daily limit. */
export function grenzeJeTagLesen(): Promise<(number | null)[]> {
  return invoke<(number | null)[]>("grenze_je_tag_lesen");
}

/** `tag` 0 is Monday; `minuten: null` removes the day's own limit, 0 is a free day. */
export function grenzeTagSetzen(tag: number, minuten: number | null): Promise<void> {
  return invoke<void>("grenze_tag_setzen", { tag, minuten });
}

export function quellenRang(fach: string): Promise<QuellenRang> {
  return invoke<QuellenRang>("quellen_rang", { fach });
}

export function quellenRangSetzen(
  fach: string,
  quellen: string[],
  hauptskriptum: string | null,
): Promise<QuellenRang> {
  return invoke<QuellenRang>("quellen_rang_setzen", { fach, quellen, hauptskriptum });
}

export function skriptCacheStatus(quelle: string): Promise<SkriptVorverarbeitungStatus> {
  return invoke<SkriptVorverarbeitungStatus>("skript_cache_status", { quelle });
}

export function skriptCacheLesen(quelle: string): Promise<SkriptCache | null> {
  return invoke<SkriptCache | null>("skript_cache_lesen", { quelle });
}

export function skriptNotationsDeltaSetzen(
  quelle: string,
  zeilen: string[],
  dateiVault?: string,
  cortexOrdner?: string,
): Promise<string[]> {
  return invoke<string[]>("skript_notations_delta_setzen", {
    quelle,
    zeilen,
    dateiVault,
    cortexOrdner,
  });
}

export function skriptVorverarbeiten(
  quelle: string,
  dateiVault?: string,
  cortexOrdner?: string,
): Promise<SkriptCache> {
  return invoke<SkriptCache>("skript_vorverarbeiten", {
    quelle,
    dateiVault,
    cortexOrdner,
  });
}

export function kapitelGraphLesen(quelle: string): Promise<KapitelGraph | null> {
  return invoke<KapitelGraph | null>("kapitel_graph_lesen", { quelle });
}

export function sitzungSteckbriefLesen(cortexOrdner: string): Promise<SitzungSteckbrief | null> {
  return invoke<SitzungSteckbrief | null>("sitzung_steckbrief_lesen", { cortexOrdner });
}
