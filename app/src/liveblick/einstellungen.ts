import { lies, schreib } from "../einstellungen/speicher";
import type { LiveStand, Modus, Quelle } from "./api";

export const LIVEBLICK_EINSTELLUNGEN_KEY = "lern.liveblickEinstellungen";
export const LIVEBLICK_KANAL_NAME = "brainfog-liveblick";
export const PAUSE_MIN_S = 1;
export const PAUSE_MAX_S = 30;

export interface LiveBlickEinstellungen {
  /** Default source highlighted in `QuelleWahlDialog`, or `null` for no preference. */
  standardQuelle: Quelle | null;
  /** Seconds of calm writing / Boox polling interval in 1..30 s. */
  pauseSekunden: number;
}

export type LiveBlickNachricht =
  | { art: "blick"; pngBase64: string; zeile: string; erzwungen: boolean; quelleTitel: string }
  | { art: "frage"; text: string; pngBase64: string | null; quelleTitel: string }
  | { art: "antwort"; text: string }
  | { art: "status"; stand: LiveStand }
  | { art: "whiteboard"; pngBase64: string }
  | { art: "schreibblatt_oeffnen" }
  | { art: "mikro" }
  | { art: "vorlesen"; an: boolean }
  | { art: "sprache"; vorlesen: boolean; mikro: boolean }
  | { art: "hallo" }
  | { art: "zustand"; modus: Modus; tutorLaeuft: boolean; antwort: string | null; vorlesen: boolean; mikro: boolean }
  | { art: "modus"; modus: Modus }
  | { art: "tutor_laeuft"; laeuft: boolean }
  | { art: "zurueck" }
  | { art: "beenden" };

export const STANDARD_LIVEBLICK_EINSTELLUNGEN: LiveBlickEinstellungen = {
  standardQuelle: "blatt",
  pauseSekunden: 3,
};

function istQuelle(wert: unknown): wert is Quelle {
  return wert === "fenster" || wert === "bereich" || wert === "blatt" || wert === "boox";
}

function clampPause(wert: unknown): number {
  if (typeof wert !== "number" || !Number.isFinite(wert)) {
    return STANDARD_LIVEBLICK_EINSTELLUNGEN.pauseSekunden;
  }
  return Math.max(PAUSE_MIN_S, Math.min(PAUSE_MAX_S, Math.round(wert)));
}

export function parsePauseSekunden(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= PAUSE_MIN_S && n <= PAUSE_MAX_S ? n : null;
}

export function ladeLiveBlickEinstellungen(): LiveBlickEinstellungen {
  const roh = lies(LIVEBLICK_EINSTELLUNGEN_KEY);
  if (!roh) return { ...STANDARD_LIVEBLICK_EINSTELLUNGEN };
  try {
    const daten: unknown = JSON.parse(roh);
    if (!daten || typeof daten !== "object" || Array.isArray(daten)) {
      return { ...STANDARD_LIVEBLICK_EINSTELLUNGEN };
    }
    const obj = daten as Record<string, unknown>;
    return {
      standardQuelle:
        obj.standardQuelle === null
          ? null
          : istQuelle(obj.standardQuelle)
            ? obj.standardQuelle
            : STANDARD_LIVEBLICK_EINSTELLUNGEN.standardQuelle,
      pauseSekunden: clampPause(obj.pauseSekunden),
    };
  } catch {
    return { ...STANDARD_LIVEBLICK_EINSTELLUNGEN };
  }
}

export function speichereLiveBlickEinstellungen(
  teil: Partial<LiveBlickEinstellungen>,
): LiveBlickEinstellungen {
  const aktuell = ladeLiveBlickEinstellungen();
  const neu: LiveBlickEinstellungen = {
    standardQuelle:
      teil.standardQuelle === undefined ? aktuell.standardQuelle : teil.standardQuelle,
    pauseSekunden:
      teil.pauseSekunden === undefined ? aktuell.pauseSekunden : clampPause(teil.pauseSekunden),
  };
  schreib(LIVEBLICK_EINSTELLUNGEN_KEY, JSON.stringify(neu));
  return neu;
}
