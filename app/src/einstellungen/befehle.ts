import { invoke } from "@tauri-apps/api/core";

// The shell commands the settings pages use. Types come from lern-core via ts-rs (typen/),
// type-only imports, so nothing from outside app/ ends up in the bundle.
import type { AussenEinstellung } from "../../../typen/AussenEinstellung";
import type { BackupNeu } from "../../../typen/BackupNeu";
import type { BackupStatus } from "../../../typen/BackupStatus";
import type { BrueckeStatus } from "../../../typen/BrueckeStatus";
import type { Einblick } from "../../../typen/Einblick";
import type { FeedbackEintrag } from "../../../typen/FeedbackEintrag";
import type { FeedbackStatus } from "../../../typen/FeedbackStatus";
import type { Idee } from "../../../typen/Idee";
import type { IdeeGesetzt } from "../../../typen/IdeeGesetzt";
import type { IdeeKaputt } from "../../../typen/IdeeKaputt";
import type { IdeeSetzen } from "../../../typen/IdeeSetzen";
import type { Ideen } from "../../../typen/Ideen";
import type { KartenGrenzen } from "../../../typen/KartenGrenzen";
import type { LernzeitHeute } from "../../../typen/LernzeitHeute";
import type { PomodoroLaengen } from "../../../typen/PomodoroLaengen";
import type { SyncErgebnis } from "../../../typen/SyncErgebnis";
import type { SyncStand } from "../../../typen/SyncStand";
import type { Zurueckgesetzt } from "../../../typen/Zurueckgesetzt";
import type { ZuruecksetzenVorschau } from "../../../typen/ZuruecksetzenVorschau";
import type { ZuruecksetzenVorschlag } from "../../../typen/ZuruecksetzenVorschlag";

export type {
  AussenEinstellung,
  BackupNeu,
  BackupStatus,
  BrueckeStatus,
  Einblick,
  FeedbackEintrag,
  FeedbackStatus,
  Idee,
  IdeeGesetzt,
  IdeeKaputt,
  IdeeSetzen,
  Ideen,
  KartenGrenzen,
  LernzeitHeute,
  PomodoroLaengen,
  SyncErgebnis,
  SyncStand,
  Zurueckgesetzt,
  ZuruecksetzenVorschau,
  ZuruecksetzenVorschlag,
};

/** What the MCP bridge may do on this device, and what it wrote last. */
export function mcpStatus(): Promise<BrueckeStatus> {
  return invoke<BrueckeStatus>("mcp_status");
}

/** The learner's release: without it the bridge only reads. */
export function mcpSchreibenSetzen(an: boolean): Promise<BrueckeStatus> {
  return invoke<BrueckeStatus>("mcp_schreiben_setzen", { an });
}

/** What ran and what stands, for the page "Einblick". Reads only. */
export function einblickStand(): Promise<Einblick> {
  return invoke<Einblick>("einblick_stand");
}

/** Daily limit in minutes, `null` without one. */
export function tagesgrenzeLesen(): Promise<number | null> {
  return invoke<number | null>("tagesgrenze_lesen");
}

/** Sets the daily limit (1 … 1440 minutes) or removes it with `null`. */
export function tagesgrenzeSetzen(minuten: number | null): Promise<void> {
  return invoke<void>("tagesgrenze_setzen", { minuten });
}

/** Minutes and new cards per day for the round of cards, the same on every device. */
export function kartenGrenzenLesen(): Promise<KartenGrenzen> {
  return invoke<KartenGrenzen>("karten_grenzen_lesen");
}

export function kartenGrenzenSetzen(g: KartenGrenzen): Promise<void> {
  return invoke<void>("karten_grenzen_setzen", { minuten: g.minuten, neue: g.neue, mcRichtig: g.mc_richtig });
}

/** Lengths of work phase and break; `an: false` or `arbeit_min: 0` switches the breaks off. */
export function pomodoroLesen(): Promise<PomodoroLaengen> {
  return invoke<PomodoroLaengen>("pomodoro_lesen");
}

export function pomodoroSetzen(l: PomodoroLaengen): Promise<void> {
  return invoke<void>("pomodoro_setzen", { an: l.an, arbeitMin: l.arbeit_min, pauseMin: l.pause_min });
}

/** A break ended: that time does not count as learning. */
export function lernpauseMerken(sekunden: number): Promise<void> {
  return invoke<void>("lernpause_merken", { sekunden });
}

/** Place and kind of calendar. The calendar address itself never comes back from the shell. */
export function aussenEinstellung(): Promise<AussenEinstellung> {
  return invoke<AussenEinstellung>("aussen_einstellung");
}

/** Looks the place up once; "" switches the weather off. */
export function wetterOrtSetzen(name: string): Promise<AussenEinstellung> {
  return invoke<AussenEinstellung>("wetter_ort_setzen", { name });
}

/** Sets an https address or the path of an .ics file; "" switches the calendar off. */
export function kalenderSetzen(quelle: string): Promise<AussenEinstellung> {
  return invoke<AussenEinstellung>("kalender_setzen", { quelle });
}

export function lernzeitHeute(): Promise<LernzeitHeute> {
  return invoke<LernzeitHeute>("lernzeit_heute");
}

/** Ids of the "Was ist neu" entries the learner has ticked off (in the vault, all devices). */
export function neuAbgehakt(): Promise<string[]> {
  return invoke<string[]>("neu_abgehakt");
}

/** Ticks off one entry; returns all ticked ids. */
export function neuAbhaken(id: string): Promise<string[]> {
  return invoke<string[]>("neu_abhaken", { id });
}

export function backupStatus(): Promise<BackupStatus> {
  return invoke<BackupStatus>("backup_status");
}

export function backupJetzt(): Promise<BackupNeu> {
  return invoke<BackupNeu>("backup_jetzt");
}

export function syncStatus(): Promise<SyncStand> {
  return invoke<SyncStand>("sync_status");
}

export function syncJetzt(): Promise<SyncErgebnis> {
  return invoke<SyncErgebnis>("sync_jetzt");
}

/** The switch "Automatisch synchronisieren", per device (`.lern/sync.json`). */
export function autoSyncAn(): Promise<boolean> {
  return invoke<boolean>("auto_sync_an");
}

/** Sets the switch and gives back what is stored now. */
export function autoSyncSetzen(an: boolean): Promise<boolean> {
  return invoke<boolean>("auto_sync_setzen", { an });
}

/** The learner's feedback files with status and answer of the lead, newest first. */
export function feedbackListe(): Promise<FeedbackEintrag[]> {
  return invoke<FeedbackEintrag[]>("feedback_liste");
}

/** Opt-in switch (default off): sync compressed feedback screenshots in the private vault repo. */
export function feedbackBilderSyncAn(): Promise<boolean> {
  return invoke<boolean>("feedback_bilder_sync_an");
}

/** Sets the opt-in switch, updates `.gitignore`, and returns the stored state. */
export function feedbackBilderSyncSetzen(an: boolean): Promise<boolean> {
  return invoke<boolean>("feedback_bilder_sync_setzen", { an });
}

/** False in a test build (debug build, own data folder, self-test): no update channel there. */
export function updateKanal(): Promise<boolean> {
  return invoke<boolean>("update_kanal");
}

/** The platform ideas from ideen.md at the vault root. */
export function ideenListe(): Promise<Ideen> {
  return invoke<Ideen>("ideen_liste");
}

/** Sets or updates an idea in ideen.md atomically. */
export function ideeSetzen(aenderung: IdeeSetzen): Promise<IdeeGesetzt> {
  return invoke<IdeeGesetzt>("idee_setzen", { aenderung });
}

/** The reset form: `fach` null is all subjects, `vor` null everything up to now (`YYYY-MM-DD`). */
export type ZuruecksetzenAuswahl = { fach: string | null; vor: string | null; verlauf: boolean };

export function zuruecksetzenVorschau(a: ZuruecksetzenAuswahl): Promise<ZuruecksetzenVorschau> {
  return invoke<ZuruecksetzenVorschau>("zuruecksetzen_vorschau", a);
}

/** Resets and returns the ID of the reset; with `vorschlag` it takes over that proposal. */
export function zuruecksetzenAusfuehren(a: ZuruecksetzenAuswahl, vorschlag: string | null = null): Promise<string> {
  return invoke<string>("zuruecksetzen_ausfuehren", { ...a, vorschlag });
}

/** Open proposals of the tutor, oldest first. */
export function zuruecksetzenVorschlaege(): Promise<ZuruecksetzenVorschlag[]> {
  return invoke<ZuruecksetzenVorschlag[]>("zuruecksetzen_vorschlaege");
}

export function zuruecksetzenVorschlagLassen(vorschlag: string): Promise<void> {
  return invoke<void>("zuruecksetzen_vorschlag_lassen", { vorschlag });
}

export function zuruecksetzenAufheben(id: string): Promise<void> {
  return invoke<void>("zuruecksetzen_aufheben", { id });
}

/** „Bisher zurückgesetzt“, newest first. */
export function zuruecksetzenListe(): Promise<Zurueckgesetzt[]> {
  return invoke<Zurueckgesetzt[]>("zuruecksetzen_liste");
}
