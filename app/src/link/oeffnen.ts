import { invoke } from "@tauri-apps/api/core";
import { leseAppSprache, uebersetze } from "../einstellungen/appSprache";

/**
 * Opens a web link in the browser. Every link of the app goes through the shell's command, which
 * checks for an http(s) URL. The opener's JS API is not used: it only opens URLs listed in the
 * capability and refused every other link quietly (Karte 1343, e.g. PR links on the Bau page).
 * Rejects with a readable message, so callers can show it instead of swallowing it.
 */
export async function linkOeffnen(url: string): Promise<void> {
  try {
    await invoke<void>("buehne_link_oeffnen", { url });
  } catch (e) {
    const grund = e instanceof Error ? e.message : String(e);
    throw new Error(
      uebersetze(
        leseAppSprache(),
        `Link ließ sich nicht öffnen: ${grund}`,
        `Could not open link: ${grund}`,
      ),
    );
  }
}
