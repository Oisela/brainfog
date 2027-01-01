import { invoke } from "@tauri-apps/api/core";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";

export type SyncV2Ziel = "aus" | "s3" | "webdav";

export interface SelektiverSync {
  logs: boolean;
  notizen_latex: boolean;
  pdfs: boolean;
  podcasts_audio: boolean;
  bilder: boolean;
  on_demand_ab_bytes?: number;
}

export interface SyncV2Konfig {
  ziel: SyncV2Ziel;
  endpoint: string;
  bucket: string;
  region: string;
  prefix: string;
  zugang: string;
  webdav_bearer: boolean;
  selektiv: SelektiverSync;
  e2e_aktiv: boolean;
  takt_s: number;
}

export interface SyncV2KonfigAntwort {
  konfig: SyncV2Konfig;
  hat_geheimnis: boolean;
  hat_e2e_schluessel: boolean;
}

export interface SyncV2KonfigEingabe {
  konfig: SyncV2Konfig;
  geheimnis?: string | null;
  geheimnis_loeschen?: boolean;
  e2e_schluessel?: string | null;
  e2e_schluessel_loeschen?: boolean;
}

export interface KonfliktBlockDto {
  index: number;
  basis: string;
  lokal: string;
  remote: string;
}

export interface DateikonfliktDto {
  pfad: string;
  lokal: string;
  remote: string;
  markiert: string;
  bloecke: KonfliktBlockDto[];
  ist_binaer: boolean;
}

export interface SyncV2BerichtDto {
  hochgeladen: string[];
  heruntergeladen: string[];
  zusammengefuehrt: string[];
  lokal_geloescht: string[];
  remote_geloescht: string[];
  uebersprungen: string[];
  konflikte: DateikonfliktDto[];
  papierkorb_snapshots: string[];
}

export type BlockWahlDto = "lokal" | "remote" | "beide";

export type KonfliktLoesungDto =
  | { strategie: "lokal_behalten" }
  | { strategie: "remote_uebernehmen" }
  | { strategie: "beide_behalten" }
  | { strategie: "absatzweise_zusammenfuehren"; wahlen: BlockWahlDto[] };

export interface SyncV2KonfliktEingabe {
  pfad: string;
  lokal: string;
  remote: string;
  markiert: string;
  loesung: KonfliktLoesungDto;
  ist_binaer: boolean;
}

export interface SyncV2KonfliktAntwort {
  haupt_pfad: string;
  kopie_pfad: string | null;
}

export type SyncV2Stand = "synchron" | "laeuft" | "offline" | "konflikt" | "fehler";

export interface SyncDateieintrag {
  pfad: string;
  aktion: "hoch" | "runter" | "merge" | "geloescht";
}

export function standardKonfig(): SyncV2Konfig {
  return {
    ziel: "aus",
    endpoint: "",
    bucket: "",
    region: "auto",
    prefix: "",
    zugang: "",
    webdav_bearer: false,
    selektiv: {
      logs: true,
      notizen_latex: true,
      pdfs: true,
      podcasts_audio: true,
      bilder: true,
    },
    e2e_aktiv: true,
    takt_s: 30,
  };
}

export function syncV2KonfigLesen(): Promise<SyncV2KonfigAntwort> {
  return invoke<SyncV2KonfigAntwort>("sync_v2_konfig_lesen");
}

export function syncV2KonfigSpeichern(eingabe: SyncV2KonfigEingabe): Promise<SyncV2KonfigAntwort> {
  return invoke<SyncV2KonfigAntwort>("sync_v2_konfig_speichern", { eingabe });
}

export function syncV2VerbindungTesten(): Promise<void> {
  return invoke<void>("sync_v2_verbindung_testen");
}

export function syncV2Abgleichen(automatisch = false): Promise<SyncV2BerichtDto> {
  return automatisch
    ? invoke<SyncV2BerichtDto>("sync_v2_abgleichen", { automatisch: true })
    : invoke<SyncV2BerichtDto>("sync_v2_abgleichen");
}

export function syncV2SchluesselErstellen(): Promise<string> {
  return invoke<string>("sync_v2_schluessel_erstellen");
}

export function syncV2KonfliktLoesen(eingabe: SyncV2KonfliktEingabe): Promise<SyncV2KonfliktAntwort> {
  return invoke<SyncV2KonfliktAntwort>("sync_v2_konflikt_loesen", { eingabe });
}

export function istOfflineFehler(text: string): boolean {
  return /offline|network|timeout|dns|unreachable|connection refused|fehler beim verbinden|nicht erreichbar/i.test(
    text,
  );
}

export function letzteDateienAusBericht(b: SyncV2BerichtDto, limit = 6): SyncDateieintrag[] {
  const liste: SyncDateieintrag[] = [
    ...b.hochgeladen.map((pfad) => ({ pfad, aktion: "hoch" as const })),
    ...b.heruntergeladen.map((pfad) => ({ pfad, aktion: "runter" as const })),
    ...b.zusammengefuehrt.map((pfad) => ({ pfad, aktion: "merge" as const })),
    ...b.lokal_geloescht.map((pfad) => ({ pfad, aktion: "geloescht" as const })),
    ...b.remote_geloescht.map((pfad) => ({ pfad, aktion: "geloescht" as const })),
  ];
  return liste.slice(0, limit);
}

export function zielName(ziel: SyncV2Ziel, sprache: AppSprache = leseAppSprache()): string {
  switch (ziel) {
    case "s3":
      return "S3 / Cloudflare R2";
    case "webdav":
      return "WebDAV";
    case "aus":
      return uebersetze(sprache, "Aus", "Off");
  }
}

export function syncFehlerText(e: unknown, sprache: AppSprache = leseAppSprache()): string {
  if (typeof e === "string" && e.trim()) return e;
  if (e instanceof Error && e.message.trim()) return e.message;
  return uebersetze(sprache, "Unbekannter Sync-Fehler.", "Unknown sync error.");
}
