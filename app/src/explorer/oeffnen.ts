import type { Datei } from "../../../typen/Datei";

/** Where Dateien keeps its open folders and file for the session (Explorer.tsx, `Gemerkt`). */
export const EXPLORER_GEMERKT = "lern.explorer";
export const DATEI_OEFFNEN = "lern-datei-oeffnen";

/** Opens this file when Dateien comes up next, or at once when it is up (NO10, „Schreiben“). */
export function oeffneInDateien(vault: string, datei: Datei): void {
  let alt: Record<string, unknown> = {};
  try {
    alt = JSON.parse(sessionStorage.getItem(EXPLORER_GEMERKT) ?? "{}");
  } catch {
    // A broken entry is replaced.
  }
  sessionStorage.setItem(EXPLORER_GEMERKT, JSON.stringify({ ...alt, offen: { vault, datei } }));
  window.dispatchEvent(new CustomEvent(DATEI_OEFFNEN, { detail: { vault, datei } }));
}
