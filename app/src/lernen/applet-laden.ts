import { parseMeta } from "../applet/protokoll";
import { testFeder } from "../applet/test-applet";
import type { LernApi } from "./api";
import type { AppletLage } from "./Spieler";

/**
 * Applet of the vault (`applets/<key>/`). Without `applet.js` there the built-in synthetic
 * test applet stands in for its own key, so the example lesson works out of the box.
 */
export async function ladeApplet(api: LernApi, key: string): Promise<AppletLage> {
  try {
    const daten = await api.applet(key);
    if (daten) return { art: "da", quelle: { meta: parseMeta(daten.meta), codeUrl: api.codeUrl(daten.code) } };
  } catch {
    // A broken meta.json is reported by `lern pruefe`; the lesson runs without the applet.
  }
  return key === testFeder.meta.key ? { art: "da", quelle: testFeder } : { art: "fehlt" };
}
