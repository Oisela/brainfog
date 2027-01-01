import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";

export type PodcastFormat = "gespraech" | "briefing" | "pruefungs_drill";
export type PodcastLaenge = "kurz" | "mittel" | "lang";
export type PodcastTiefe = "ueberblick" | "pruefungsniveau" | "fokus_luecken";
export type PodcastAnbieter = "gemini_tts" | "eleven_labs";
export type PodcastJobStatus = "laeuft" | "fertig" | "abgebrochen" | "fehler";

export interface SprecherTurn {
  sprecher: string;
  text: string;
  start_s: number;
  ende_s: number;
  pause_nach_s?: number | null;
}

export interface PodcastKapitel {
  titel: string;
  start_s: number;
  ende_s: number;
  turns: SprecherTurn[];
}

export interface PodcastLesezeichen {
  id: string;
  zeit_s: number;
  zitat: string;
  frage?: string | null;
  erstellt_am: string;
}

export interface PodcastFolge {
  schema: number;
  id: string;
  slug: string;
  titel: string;
  format: PodcastFormat;
  laenge: PodcastLaenge;
  tiefe: PodcastTiefe;
  sprache: string;
  anbieter: PodcastAnbieter;
  quellen: string[];
  audio_datei?: string | null;
  dauer_s: number;
  gehoert_s: number;
  erstellt_am: string;
  kapitel: PodcastKapitel[];
  lesezeichen: PodcastLesezeichen[];
}

export interface KostenVorschau {
  zeichen: number;
  stille_s: number;
  dauer_s: number;
  kosten_usd: number;
}

export interface PodcastQuelle {
  id: string;
  titel: string;
  art: "thema" | "notiz" | "lektion" | "pdf" | string;
}

export interface SkriptAuftrag {
  fach: string;
  titel?: string | null;
  quellen: string[];
  format: PodcastFormat;
  laenge: PodcastLaenge;
  tiefe: PodcastTiefe;
  sprache: string;
  anbieter: PodcastAnbieter;
  wunsch?: string | null;
}

export interface SkriptEntwurfErgebnis {
  folge: PodcastFolge;
  vorschau: KostenVorschau;
  hinweis?: string | null;
}

export interface PodcastJobStand {
  status: PodcastJobStatus;
  fach: string;
  slug: string;
  titel: string;
  kapitel_fertig: number;
  kapitel_gesamt: number;
  meldung: string;
  fehler?: string | null;
  kosten_usd: number;
}

export interface ExportErgebnis {
  pfad: string;
  format: string;
  bytes: number;
}

export const TEMPI = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export function formatLabel(format: PodcastFormat, sprache: AppSprache = leseAppSprache()): string {
  switch (format) {
    case "gespraech":
      return uebersetze(sprache, "Gespräch (2 Stimmen)", "Conversation (2 voices)");
    case "briefing":
      return uebersetze(sprache, "Briefing (1 Stimme)", "Briefing (1 voice)");
    case "pruefungs_drill":
      return uebersetze(sprache, "Prüfungs-Drill (mit Denkpause)", "Exam drill (with thinking pause)");
  }
}

export function formatKurz(format: PodcastFormat, sprache: AppSprache = leseAppSprache()): string {
  switch (format) {
    case "gespraech":
      return uebersetze(sprache, "Gespräch", "Conversation");
    case "briefing":
      return uebersetze(sprache, "Briefing", "Briefing");
    case "pruefungs_drill":
      return uebersetze(sprache, "Prüfungs-Drill", "Exam drill");
  }
}

export function anbieterLabel(anbieter: PodcastAnbieter, sprache: AppSprache = leseAppSprache()): string {
  return anbieter === "gemini_tts"
    ? uebersetze(sprache, "Gemini TTS (günstig)", "Gemini TTS (affordable)")
    : uebersetze(sprache, "ElevenLabs (Top-Stimmen)", "ElevenLabs (top voices)");
}

export function formatiereZeit(sekunden: number): string {
  if (!Number.isFinite(sekunden) || sekunden <= 0) return "0:00";
  const ganz = Math.floor(sekunden);
  const h = Math.floor(ganz / 3600);
  const m = Math.floor((ganz % 3600) / 60);
  const s = ganz % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatiereKosten(usd: number, sprache: AppSprache = leseAppSprache()): string {
  if (!Number.isFinite(usd) || usd <= 0) return sprache === "en" ? "$0.00" : "0,00 $";
  if (usd < 0.01) return sprache === "en" ? "< $0.01" : "< 0,01 $";
  return sprache === "en" ? `$${usd.toFixed(2)}` : `${usd.toFixed(2).replace(".", ",")} $`;
}

export function fortschrittProzent(gehoertS: number, dauerS: number): number {
  if (!Number.isFinite(gehoertS) || !Number.isFinite(dauerS) || dauerS <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((gehoertS / dauerS) * 100)));
}

/** Matches the active chapter and turn index for the current playback time (including drill silence). */
export function aktiverTurnIndex(
  kapitel: PodcastKapitel[],
  positionS: number,
): { kapitel: number; turn: number } | null {
  if (kapitel.length === 0) return null;
  let letzter: { kapitel: number; turn: number } | null = null;
  for (let ki = 0; ki < kapitel.length; ki++) {
    const turns = kapitel[ki].turns;
    for (let ti = 0; ti < turns.length; ti++) {
      const t = turns[ti];
      const pause = t.pause_nach_s && t.pause_nach_s > 0 ? t.pause_nach_s : 0;
      const endeMitPause = t.ende_s + pause;
      letzter = { kapitel: ki, turn: ti };
      if (positionS < endeMitPause) return { kapitel: ki, turn: ti };
    }
  }
  return letzter;
}
