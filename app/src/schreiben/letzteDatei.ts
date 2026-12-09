import { lies, schreib } from "../einstellungen/speicher";

/**
 * The Markdown file of Dateien he last wrote in (NO10); per device, like every view setting. Only its
 * fixed ID: the path goes stale when he renames the file, so Dateien looks it up on opening.
 */
export const LETZTE_DATEI_KEY = "lern.schreiben.letzteDatei";

export interface LetzteDatei {
  vault: string;
  kennung: string;
}

export function merkeDatei(vault: string, kennung: string): void {
  schreib(LETZTE_DATEI_KEY, JSON.stringify({ vault, kennung } satisfies LetzteDatei));
}

export function letzteDatei(): LetzteDatei | null {
  try {
    const l = JSON.parse(lies(LETZTE_DATEI_KEY) ?? "null") as LetzteDatei | null;
    return l && typeof l.vault === "string" && typeof l.kennung === "string" ? l : null;
  } catch {
    return null;
  }
}
