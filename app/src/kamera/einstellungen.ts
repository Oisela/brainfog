import { lies, schreib } from "../einstellungen/speicher";
import type { KameraModus } from "./typen";

export const KAMERA_EINSTELLUNGEN_KEY = "lern.kameraEinstellungen";
export const KAMERA_KANAL_NAME = "brainfog-kamera";

export interface KameraEinstellungen {
  /** Preferred camera `deviceId`, or `""` for the system default. */
  standardKamera: string;
  /** Default capture trigger mode when opening the camera panel. */
  standardModus: KameraModus;
}

export interface KameraBildNachricht {
  dataUrl: string;
  jpegBase64: string | null;
  bereich: string;
  erzwungen: boolean;
  anLiveGesendet: boolean;
}

const STANDARD_EINSTELLUNGEN: KameraEinstellungen = {
  standardKamera: "",
  standardModus: "manuell",
};

function istModus(wert: unknown): wert is KameraModus {
  return wert === "manuell" || wert === "auto" || wert === "live";
}

export function ladeKameraEinstellungen(): KameraEinstellungen {
  const roh = lies(KAMERA_EINSTELLUNGEN_KEY);
  if (!roh) return { ...STANDARD_EINSTELLUNGEN };
  try {
    const daten: unknown = JSON.parse(roh);
    if (!daten || typeof daten !== "object" || Array.isArray(daten)) {
      return { ...STANDARD_EINSTELLUNGEN };
    }
    const obj = daten as Record<string, unknown>;
    return {
      standardKamera: typeof obj.standardKamera === "string" ? obj.standardKamera : "",
      standardModus: istModus(obj.standardModus) ? obj.standardModus : "manuell",
    };
  } catch {
    return { ...STANDARD_EINSTELLUNGEN };
  }
}

export function speichereKameraEinstellungen(
  teil: Partial<KameraEinstellungen>,
): KameraEinstellungen {
  const neu: KameraEinstellungen = {
    ...ladeKameraEinstellungen(),
    ...teil,
  };
  schreib(KAMERA_EINSTELLUNGEN_KEY, JSON.stringify(neu));
  return neu;
}
