import type { Datei } from "../../../typen/Datei";
import { lies, schreib } from "../einstellungen/speicher";

/** The Markdown file of Dateien he last wrote in (NO10); per device, like every view setting. */
export const LETZTE_DATEI_KEY = "lern.schreiben.letzteDatei";

export interface LetzteDatei {
  vault: string;
  datei: Datei;
}

export function merkeDatei(vault: string, datei: Datei): void {
  schreib(LETZTE_DATEI_KEY, JSON.stringify({ vault, datei } satisfies LetzteDatei));
}

export function letzteDatei(): LetzteDatei | null {
  try {
    const l = JSON.parse(lies(LETZTE_DATEI_KEY) ?? "null") as LetzteDatei | null;
    return l && typeof l.vault === "string" && typeof l.datei?.kennung === "string" ? l : null;
  } catch {
    return null;
  }
}
