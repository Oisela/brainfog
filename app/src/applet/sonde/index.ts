import { parseMeta } from "../protokoll";
import type { AppletQuelle } from "../rahmen";
import meta from "./meta.json";

// The probe lives in public/applet/ with a fixed URL, because sonde-roh.html (no hardening)
// must load it without any URL fragment an applet could forge. Relative to the app root,
// resolved against `document.baseURI` like the other applet URLs.

/** The probe applet of the release gate. Not a lesson applet, never shown to the learner. */
export const sandboxSonde: AppletQuelle = { meta: parseMeta(meta), codeUrl: "applet/sonde.js" };

/** The same probe in a tafel frame (tafel.html, RG-TAFEL): KaTeX, styles, local fonts. */
export const sandboxTafelSonde: AppletQuelle = {
  meta: parseMeta(meta),
  codeUrl: "applet/sonde.js",
  html: '<p id="tafel-sonde-formel">Tafel $E = mc^2$</p>',
};

/** The same probe in a sandboxed frame without haertung.js (measurement only). */
export const SONDE_ROH_PFAD = "applet/sonde-roh.html";
