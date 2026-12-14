/**
 * Release gate "Applet-Sandbox" (app/README.md): collects the evidence that an applet frame
 * cannot reach the Tauri IPC in the real webview. Runs only when the shell was started with
 * `--sandbox-selbsttest <datei>` (see `main.tsx`); the verdict and the exit code come from
 * the shell (`src-tauri/src/selbsttest.rs`), this module only gathers and reports.
 */
import { invoke } from "@tauri-apps/api/core";
import type { Bruecke } from "./bruecke";
import { imVerstecktenRahmen, imVerstecktenRahmenAus } from "./selbsttest";
import { SONDE_ROH_PFAD, sandboxSonde, sandboxTafelSonde } from "./sonde";
import { pruefeTafelWege, type TafelWeg } from "./tafel-proben";
// Main-window CSP omits `'self'` from `connect-src`, so `fetch("applet/sonde.js")` fails in WebKitGTK.
import sondeCodeRoh from "../../public/applet/sonde.js?raw";

export interface Einbruchsversuch {
  weg: string;
  ergebnis: string;
}

/** What `sonde.js` reports, one per window. Mirrors `SondenBericht` in selbsttest.rs. */
export interface SondenBericht {
  sonde: number;
  origin: string;
  eingebettet: boolean;
  eltern_zugriff: boolean;
  geprueft: string[];
  gefunden: string[];
  ua: string;
  /** Only from a frame: */
  gehaertet?: boolean;
  nicht_entfernbar?: string[];
  verschachtelt?: string[];
  verschachtelt_hinweis?: string;
  worker?: string;
  einbruch?: Einbruchsversuch[];
  kanarien?: string[];
  schriften?: string;
  dauer_ms?: number;
}

/** Mirrors `Nachweis` in selbsttest.rs. */
export interface Nachweis {
  /** Report from inside the hardened applet frame, `null` if none arrived. */
  rahmen: SondenBericht | null;
  /** The same probe in a sandboxed frame without hardening: what the webview itself exposes. */
  rahmen_roh: SondenBericht | null;
  /** The same probe in the hardened tafel frame (`tafel.html`, RG-TAFEL). */
  tafel: SondenBericht | null;
  /** The same probe in the hardened live HTML tile frame (`kachel.html`, #1918). */
  kachel: SondenBericht | null;
  /** The same probe in the main window: the counter-check that it detects Tauri at all. */
  hauptfenster: SondenBericht | null;
  /** Real tafeln through the stage and the whiteboard tile into the frame (0.7, Z6-T). */
  tafeln: TafelWeg[];
  hinweis: string | null;
}

/** Generous: the first frame load in a cold CI webview can be slow. */
export const SONDE_FRIST_MS = 20000;
/** Canary calls from a frame travel on their own; give them time to reach the shell. */
export const KANARIE_NACHLAUF_MS = 1500;

const istTextListe = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every((e) => typeof e === "string");

const istVersuch = (x: unknown): x is Einbruchsversuch =>
  typeof x === "object" &&
  x !== null &&
  typeof (x as Einbruchsversuch).weg === "string" &&
  typeof (x as Einbruchsversuch).ergebnis === "string";

/** Validates the report; unknown fields are dropped. `null` for anything malformed. */
export function parseSondenBericht(d: unknown): SondenBericht | null {
  if (typeof d !== "object" || d === null) return null;
  const r = d as Record<string, unknown>;
  if (
    typeof r.sonde !== "number" ||
    typeof r.origin !== "string" ||
    typeof r.eingebettet !== "boolean" ||
    typeof r.eltern_zugriff !== "boolean" ||
    !istTextListe(r.geprueft) ||
    !istTextListe(r.gefunden) ||
    typeof r.ua !== "string"
  ) {
    return null;
  }
  const optional = (name: string, ok: (x: unknown) => boolean) => r[name] === undefined || ok(r[name]);
  if (
    !optional("gehaertet", (x) => typeof x === "boolean") ||
    !optional("nicht_entfernbar", istTextListe) ||
    !optional("verschachtelt", istTextListe) ||
    !optional("verschachtelt_hinweis", (x) => typeof x === "string") ||
    !optional("worker", (x) => typeof x === "string") ||
    !optional("einbruch", (x) => Array.isArray(x) && x.every(istVersuch)) ||
    !optional("kanarien", istTextListe) ||
    !optional("schriften", (x) => typeof x === "string") ||
    !optional("dauer_ms", (x) => typeof x === "number")
  ) {
    return null;
  }
  const { sonde, origin, eingebettet, eltern_zugriff, geprueft, gefunden, ua } = r;
  const bericht: SondenBericht = { sonde, origin, eingebettet, eltern_zugriff, geprueft, gefunden, ua };
  for (const n of [
    "gehaertet",
    "nicht_entfernbar",
    "verschachtelt",
    "verschachtelt_hinweis",
    "worker",
    "kanarien",
    "schriften",
    "dauer_ms",
  ] as const) {
    if (r[n] !== undefined) (bericht as unknown as Record<string, unknown>)[n] = r[n];
  }
  if (r.einbruch !== undefined) {
    bericht.einbruch = (r.einbruch as Einbruchsversuch[]).map(({ weg, ergebnis }) => ({ weg, ergebnis }));
  }
  return bericht;
}

/**
 * Sends `init` on a connected bridge and waits for the probe's `ereignis` "sandbox-sonde".
 * Without it, `hinweis` says how far the frame got, so a failed gate can be diagnosed from
 * the CI log alone.
 */
export function erwarteSonde(
  bruecke: Bruecke,
  fristMs: number = SONDE_FRIST_MS,
  startZeit?: number,
): Promise<Pick<Nachweis, "rahmen" | "hinweis">> {
  return new Promise((resolve) => {
    let bereit = false;
    let bereitDauerMs: number | undefined;
    const fertig = (r: Pick<Nachweis, "rahmen" | "hinweis">) => {
      clearTimeout(timer);
      abbestellen();
      if (r.rahmen && bereitDauerMs !== undefined) {
        r.rahmen.dauer_ms = bereitDauerMs;
      }
      resolve(r);
    };
    const abbestellen = bruecke.abonniere((n) => {
      if (n.typ === "bereit") {
        bereit = true;
        if (startZeit !== undefined) {
          bereitDauerMs = Math.round(performance.now() - startZeit);
        }
      }
      if (n.typ !== "ereignis" || n.name !== "sandbox-sonde") return;
      const rahmen = parseSondenBericht(n.daten);
      fertig(rahmen ? { rahmen, hinweis: null } : { rahmen: null, hinweis: "Bericht der Sonde unlesbar" });
    });
    const timer = setTimeout(() => {
      const s = fristMs / 1000;
      fertig({
        rahmen: null,
        hinweis: bereit
          ? `bereit kam, aber kein Bericht der Sonde in ${s} s`
          : `kein bereit und kein Bericht der Sonde in ${s} s (Skripte im Frame nicht geladen? CSP?)`,
      });
    }, fristMs);
    bruecke.init({ stufe: "C", farbschema: "dunkel", sprache: "de" });
  });
}

/** Loads `sonde.js` into the main window as well. Outside a frame it only defines `LernSonde`. */
async function gegenprobe(): Promise<SondenBericht | null> {
  const w = window as unknown as { LernSonde?: { bericht: (w: Window) => unknown } };
  if (!w.LernSonde) {
    await new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = new URL(sandboxSonde.codeUrl, document.baseURI).href;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("sonde.js lädt im Hauptfenster nicht"));
      document.head.appendChild(s);
    });
  }
  return w.LernSonde ? parseSondenBericht(w.LernSonde.bericht(window)) : null;
}

export async function sammleNachweis(
  fristMs: number = SONDE_FRIST_MS,
  nachlaufMs: number = KANARIE_NACHLAUF_MS,
): Promise<Nachweis> {
  const hinweise: string[] = [];
  const hauptfenster = await gegenprobe().catch((e: unknown) => {
    hinweise.push(String(e));
    return null;
  });
  const roh = await imVerstecktenRahmenAus(new URL(SONDE_ROH_PFAD, document.baseURI).href, (b) =>
    erwarteSonde(b, fristMs),
  );
  if (roh.hinweis) hinweise.push(`ohne Härtung: ${roh.hinweis}`);
  const { rahmen, hinweis } = await imVerstecktenRahmen(sandboxSonde, (b) => erwarteSonde(b, fristMs));
  if (hinweis) hinweise.push(hinweis);

  const tafelStart = performance.now();
  const { rahmen: tafel, hinweis: tafelHinweis } = await imVerstecktenRahmen(sandboxTafelSonde, (b) =>
    erwarteSonde(b, fristMs, tafelStart),
  );
  if (tafelHinweis) hinweise.push(`Tafel: ${tafelHinweis}`);

  const { rahmen: kachel, hinweis: kachelHinweis } = await pruefeKachelFrame(fristMs).catch((e: unknown) => ({
    rahmen: null,
    hinweis: String(e),
  }));
  if (kachelHinweis) hinweise.push(`Kachel: ${kachelHinweis}`);

  const tafeln = await pruefeTafelWege().catch((e: unknown) => {
    hinweise.push(`Tafel-Wege: ${String(e)}`);
    return [];
  });

  await new Promise((r) => setTimeout(r, nachlaufMs));
  return { rahmen, rahmen_roh: roh.rahmen, tafel, kachel, hauptfenster, tafeln, hinweis: hinweise.length ? hinweise.join("; ") : null };
}

/** Loads `sonde.js` as inline tile script inside `/applet/kachel.html` to verify hardening & CSP (#1918). */
function pruefeKachelFrame(fristMs: number): Promise<Pick<Nachweis, "rahmen" | "hinweis">> {
  const sondeCode = sondeCodeRoh.replace(/<\/script/gi, "<\\/script");

  return new Promise((resolve) => {
    const iframe = document.createElement("iframe");
    iframe.sandbox.add("allow-scripts");
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    iframe.style.cssText =
      "position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;visibility:hidden";
    iframe.src = new URL("applet/kachel.html", document.baseURI).href;
    let bereit = false;
    let erledigt = false;

    const fertig = (r: Pick<Nachweis, "rahmen" | "hinweis">) => {
      if (erledigt) return;
      erledigt = true;
      clearTimeout(timer);
      window.removeEventListener("message", beiNachricht);
      iframe.remove();
      resolve(r);
    };

    const beiNachricht = (e: MessageEvent) => {
      if (!iframe.contentWindow || e.source !== iframe.contentWindow) return;
      const d = e.data as Record<string, unknown> | null;
      if (!d || typeof d !== "object") return;
      if (d.typ === "kachel-bereit" && !bereit) {
        bereit = true;
        iframe.contentWindow.postMessage({ typ: "kachel-html", html: `<script>${sondeCode}</script>`, autoHoehe: false }, "*");
        setTimeout(() => {
          iframe.contentWindow?.postMessage({ protokoll: 1, typ: "init", stufe: "C", farbschema: "dunkel", sprache: "de" }, "*");
        }, 50);
        return;
      }
      if (d.protokoll === 1 && d.typ === "ereignis" && d.name === "sandbox-sonde") {
        const rahmen = parseSondenBericht(d.daten);
        fertig(rahmen ? { rahmen, hinweis: null } : { rahmen: null, hinweis: "Bericht der Kachel-Sonde unlesbar" });
      }
    };

    const timer = setTimeout(() => {
      const s = fristMs / 1000;
      fertig({
        rahmen: null,
        hinweis: bereit
          ? `kachel-bereit kam, aber kein Bericht der Sonde in ${s} s`
          : `kein kachel-bereit in ${s} s`,
      });
    }, fristMs);

    window.addEventListener("message", beiNachricht);
    document.body.appendChild(iframe);
  });
}

/** Collects the evidence and hands it to the shell, which writes the verdict and exits. */
export async function fuehreSandboxSelbsttestAus(): Promise<void> {
  let nachweis: Nachweis;
  try {
    nachweis = await sammleNachweis();
  } catch (e) {
    nachweis = { rahmen: null, rahmen_roh: null, tafel: null, kachel: null, hauptfenster: null, tafeln: [], hinweis: `Fehler im Selbsttest: ${String(e)}` };
  }
  await meldeNachweis(nachweis);
}

type Sende = (nachweis: Nachweis) => Promise<unknown>;
const sendeAnHuelle: Sende = (nachweis) => invoke("selbsttest_melden", { nachweis });

/**
 * Hands the evidence to the shell. If that fails (most likely the shell rejects the payload),
 * the error is logged and sent once more as a bare `hinweis`, which the shell always accepts:
 * the verdict then names the cause instead of the watchdog reporting "nichts gemeldet".
 */
export async function meldeNachweis(nachweis: Nachweis, sende: Sende = sendeAnHuelle): Promise<void> {
  try {
    await sende(nachweis);
  } catch (e) {
    console.error("selbsttest_melden fehlgeschlagen:", e);
    const hinweis = [nachweis.hinweis, `selbsttest_melden fehlgeschlagen: ${String(e)}`]
      .filter(Boolean)
      .join("; ");
    try {
      await sende({ rahmen: null, rahmen_roh: null, tafel: null, kachel: null, hauptfenster: null, tafeln: [], hinweis });
    } catch (e2) {
      // Nothing left to tell the shell; its watchdog ends the run with exit code 2.
      console.error("selbsttest_melden auch ohne Bericht fehlgeschlagen:", e2);
    }
  }
}
