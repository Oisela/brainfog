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

const GEMINI_TTS_USD_JE_1000 = 0.006;
const ELEVENLABS_USD_JE_1000 = 0.04;
const ZEICHEN_PRO_SEKUNDE = 15;

export function formatLabel(format: PodcastFormat): string {
  switch (format) {
    case "gespraech":
      return "Gespräch (2 Stimmen)";
    case "briefing":
      return "Briefing (1 Stimme)";
    case "pruefungs_drill":
      return "Prüfungs-Drill (mit Denkpause)";
  }
}

export function formatKurz(format: PodcastFormat): string {
  switch (format) {
    case "gespraech":
      return "Gespräch";
    case "briefing":
      return "Briefing";
    case "pruefungs_drill":
      return "Prüfungs-Drill";
  }
}

export function anbieterLabel(anbieter: PodcastAnbieter): string {
  return anbieter === "gemini_tts" ? "Gemini TTS (günstig)" : "ElevenLabs (Top-Stimmen)";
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

export function formatiereKosten(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "0,00 $";
  if (usd < 0.01) return "< 0,01 $";
  return `${usd.toFixed(2).replace(".", ",")} $`;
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

/** Local mirror of `lern_core::podcast::schaetze_vorschau` for live preview while editing. */
export function berechneVorschauLokal(
  kapitel: PodcastKapitel[],
  anbieter: PodcastAnbieter,
): KostenVorschau {
  let zeichen = 0;
  let stilleS = 0;
  for (const k of kapitel) {
    for (const t of k.turns) {
      zeichen += t.text.trim().length;
      if (t.pause_nach_s && Number.isFinite(t.pause_nach_s) && t.pause_nach_s > 0) {
        stilleS += t.pause_nach_s;
      }
    }
  }
  const preis = anbieter === "gemini_tts" ? GEMINI_TTS_USD_JE_1000 : ELEVENLABS_USD_JE_1000;
  return {
    zeichen,
    stille_s: stilleS,
    dauer_s: zeichen / ZEICHEN_PRO_SEKUNDE + stilleS,
    kosten_usd: (zeichen / 1000) * preis,
  };
}
