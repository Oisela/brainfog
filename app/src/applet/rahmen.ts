import katexUrl from "katex/dist/katex.min.js?url&no-inline";
import autoRenderUrl from "katex/dist/contrib/auto-render.min.js?url&no-inline";
import katexStilUrl from "katex/dist/katex.min.css?url&no-inline";
import kitUrl from "./kit/applet-kit.js?url&no-inline";
import kitStilUrl from "./kit/applet-kit.css?url&no-inline";
import einpassenUrl from "./einpassen.js?url&no-inline";
import tafelRahmenUrl from "./tafel-rahmen.js?url&no-inline";
import tafelStilUrl from "./tafel-rahmen.css?url&no-inline";
import schriftenUrl from "../design/schriften/schriften.css?url&no-inline";
import tokensUrl from "../design/tokens.css?url&no-inline";
import type { Meta } from "./protokoll";
import { leseAppletThema } from "../lernen/farbschema";

/** Everything the host needs to start one applet, or a tafel (docs/format/tafeln.md). */
export interface AppletQuelle {
  meta: Meta;
  /** URL of `applet.js`, or of `tafel.js` (empty for a tafel without script). */
  codeUrl: string;
  /** Only a tafel: its markup, which the frame puts in place before the scripts. */
  html?: string;
  /** Only a tafel from a template: its data, `window.__TAFEL_DATEN__` in the frame. */
  daten?: unknown;
  /** Only a tafel with `geruest: 1`: an explanation tile, which gets the Grundgerüst (0.8.9). */
  geruest?: boolean;
}

/**
 * Never add `allow-same-origin`: it would give the applet the origin of the app and with it
 * the Tauri IPC. Without it the iframe has the opaque origin "null" and no access to the parent.
 */
export const SANDBOX = "allow-scripts";

/** The frame page is a static file of the app (see `public/applet/frame.html`). */
const FRAME_PFAD = "applet/frame.html";
/** The same frame for a tafel, with styles and fonts of its own (`public/applet/tafel.html`). */
const TAFEL_PFAD = "applet/tafel.html";
/**
 * The Grundgerüst of an explanation tile and its drawing kit `Bild`, static files next to the
 * frame page. The kit needs `Erklaer`, so it comes second.
 */
const ERKLAER_PFADE = ["applet/erklaer", "applet/erklaer-bild"];

/**
 * URL for the applet iframe.
 *
 * Why a separate page and no `srcdoc`: a `srcdoc` (or blob/data) document inherits the CSP of
 * the app, and the app must not allow `'unsafe-inline'` for scripts, so an inline applet
 * would be blocked. Blob URLs do not help either: a sandboxed frame has an opaque origin and
 * may not load blob URLs of the app. A real page of the app with external scripts satisfies
 * `script-src 'self'` without loosening anything.
 *
 * What to load travels in the fragment, which no server ever sees: the frame loader sets
 * `__APPLET_META__` and inserts the scripts (kit first, then the applet) and the styles
 * (bundled fonts, design tokens, kit) and the active theme tokens, so the stage looks as one
 * from the first paint; subsequent theme switches arrive live via `init`.
 * All URLs are made absolute because the frame lives in another path.
 *
 * `einpassen` (a tile on the board, AR1): the page, of a tafel and of an applet, is drawn smaller
 * until all of it shows, in width and in height, because a tile cannot scroll. Not in the tutor window, where a tafel scrolls.
 */
export function appletUrl(
  quelle: AppletQuelle,
  basis: string = document.baseURI,
  farbwelt: string | undefined = globalThis.document?.documentElement.dataset.farbwelt,
  webgl = false,
  einpassen = false,
): string {
  const abs = (u: string) => new URL(u, basis).href;
  const app = new URL(import.meta.env.BASE_URL, basis);
  const tafel = quelle.html !== undefined;
  // Before the page's script, so `Erklaer`, `Bild` and the takt its loops call exist when it runs.
  const geruest = (endung: string) => (tafel && quelle.geruest ? ERKLAER_PFADE.map((p) => new URL(`${p}.${endung}`, app).href) : []);
  const modus = globalThis.document?.documentElement.dataset.theme;
  const aktivThema = leseAppletThema(globalThis.document?.documentElement);
  const thema =
    modus === "hell" || modus === "dunkel" || Object.keys(aktivThema).length > 0
      ? { ...(modus === "hell" || modus === "dunkel" ? { modus } : {}), ...aktivThema }
      : undefined;
  const daten = tafel
    ? {
        meta: quelle.meta,
        farbwelt,
        ...(thema ? { thema } : {}),
        html: quelle.html,
        daten: quelle.daten ?? null,
        stile: [abs(schriftenUrl), abs(tokensUrl), abs(katexStilUrl), abs(tafelStilUrl), ...geruest("css")],
        // KaTeX before its auto-render and the kit, then the frame side of the tafel, the page last.
        skripte: [abs(katexUrl), abs(autoRenderUrl), abs(kitUrl), abs(tafelRahmenUrl), ...geruest("js"), ...(quelle.codeUrl ? [abs(quelle.codeUrl)] : [])],
      }
    : {
        meta: quelle.meta,
        farbwelt,
        ...(thema ? { thema } : {}),
        stile: [abs(schriftenUrl), abs(tokensUrl), abs(kitStilUrl)],
        skripte: [abs(kitUrl), abs(quelle.codeUrl), ...(einpassen ? [abs(einpassenUrl)] : [])],
      };
  if (einpassen) Object.assign(daten, { einpassen: true });
  const seite = new URL(tafel ? TAFEL_PFAD : FRAME_PFAD, app).href;
  return `${seite}#${encodeURIComponent(JSON.stringify(webgl ? { ...daten, webgl } : daten))}`;
}
