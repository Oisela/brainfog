import type { Datei } from "../../../typen/Datei";

/** Where Dateien keeps its open folders and file for the session (Explorer.tsx, `Gemerkt`). */
export const EXPLORER_GEMERKT = "lern.explorer";
export const DATEI_OEFFNEN = "lern-datei-oeffnen";

/** A file known only by its ID; an empty path marks it as not looked up yet. */
export const ohnePfad = (kennung: string): Datei => ({ kennung, pfad: "", art: null, cortex: null, herkunft: null, da: true });

/**
 * Opens the file with this ID when Dateien comes up next, or at once when it is up (NO10, „Schreiben“).
 * Without its path: Dateien fills it in from the tree it loads (`ohnePfad` until then).
 */
export function oeffneInDateien(vault: string, kennung: string): void {
  const datei = ohnePfad(kennung);
  let alt: Record<string, unknown> = {};
  try {
    alt = JSON.parse(sessionStorage.getItem(EXPLORER_GEMERKT) ?? "{}");
  } catch {
    // A broken entry is replaced.
  }
  sessionStorage.setItem(EXPLORER_GEMERKT, JSON.stringify({ ...alt, offen: { vault, datei } }));
  window.dispatchEvent(new CustomEvent(DATEI_OEFFNEN, { detail: { vault, kennung } }));
}
