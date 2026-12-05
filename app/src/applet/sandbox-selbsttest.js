/**
 * Release gate "Applet-Sandbox" (app/README.md): collects the evidence that an applet frame
 * cannot reach the Tauri IPC in the real webview. Runs only when the shell was started with
 * `--sandbox-selbsttest <datei>` (see `main.tsx`); the verdict and the exit code come from
 * the shell (`src-tauri/src/selbsttest.rs`), this module only gathers and reports.
 */
import { invoke } from "@tauri-apps/api/core";
import { imVerstecktenRahmen, imVerstecktenRahmenAus } from "./selbsttest";
import { SONDE_ROH_PFAD, sandboxSonde, sandboxTafelSonde } from "./sonde";
import { pruefeTafelWege } from "./tafel-proben";
/** Generous: the first frame load in a cold CI webview can be slow. */
export const SONDE_FRIST_MS = 20000;
/** Canary calls from a frame travel on their own; give them time to reach the shell. */
export const KANARIE_NACHLAUF_MS = 1500;
const istTextListe = (x) => Array.isArray(x) && x.every((e) => typeof e === "string");
const istVersuch = (x) => typeof x === "object" &&
    x !== null &&
    typeof x.weg === "string" &&
    typeof x.ergebnis === "string";
/** Validates the report; unknown fields are dropped. `null` for anything malformed. */
export function parseSondenBericht(d) {
    if (typeof d !== "object" || d === null)
        return null;
    const r = d;
    if (typeof r.sonde !== "number" ||
        typeof r.origin !== "string" ||
        typeof r.eingebettet !== "boolean" ||
        typeof r.eltern_zugriff !== "boolean" ||
        !istTextListe(r.geprueft) ||
        !istTextListe(r.gefunden) ||
        typeof r.ua !== "string") {
        return null;
    }
    const optional = (name, ok) => r[name] === undefined || ok(r[name]);
    if (!optional("gehaertet", (x) => typeof x === "boolean") ||
        !optional("nicht_entfernbar", istTextListe) ||
        !optional("verschachtelt", istTextListe) ||
        !optional("verschachtelt_hinweis", (x) => typeof x === "string") ||
        !optional("worker", (x) => typeof x === "string") ||
        !optional("einbruch", (x) => Array.isArray(x) && x.every(istVersuch)) ||
        !optional("kanarien", istTextListe) ||
        !optional("schriften", (x) => typeof x === "string") ||
        !optional("dauer_ms", (x) => typeof x === "number")) {
        return null;
    }
    const { sonde, origin, eingebettet, eltern_zugriff, geprueft, gefunden, ua } = r;
    const bericht = { sonde, origin, eingebettet, eltern_zugriff, geprueft, gefunden, ua };
    for (const n of [
        "gehaertet",
        "nicht_entfernbar",
        "verschachtelt",
        "verschachtelt_hinweis",
        "worker",
        "kanarien",
        "schriften",
        "dauer_ms",
    ]) {
        if (r[n] !== undefined)
            bericht[n] = r[n];
    }
    if (r.einbruch !== undefined) {
        bericht.einbruch = r.einbruch.map(({ weg, ergebnis }) => ({ weg, ergebnis }));
    }
    return bericht;
}
/**
 * Sends `init` on a connected bridge and waits for the probe's `ereignis` "sandbox-sonde".
 * Without it, `hinweis` says how far the frame got, so a failed gate can be diagnosed from
 * the CI log alone.
 */
export function erwarteSonde(bruecke, fristMs = SONDE_FRIST_MS, startZeit) {
    return new Promise((resolve) => {
        let bereit = false;
        let bereitDauerMs;
        const fertig = (r) => {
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
            if (n.typ !== "ereignis" || n.name !== "sandbox-sonde")
                return;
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
async function gegenprobe() {
    const w = window;
    if (!w.LernSonde) {
        await new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = new URL(sandboxSonde.codeUrl, document.baseURI).href;
            s.onload = () => resolve();
            s.onerror = () => reject(new Error("sonde.js lädt im Hauptfenster nicht"));
            document.head.appendChild(s);
        });
    }
    return w.LernSonde ? parseSondenBericht(w.LernSonde.bericht(window)) : null;
}
export async function sammleNachweis(fristMs = SONDE_FRIST_MS, nachlaufMs = KANARIE_NACHLAUF_MS) {
    const hinweise = [];
    const hauptfenster = await gegenprobe().catch((e) => {
        hinweise.push(String(e));
        return null;
    });
    const roh = await imVerstecktenRahmenAus(new URL(SONDE_ROH_PFAD, document.baseURI).href, (b) => erwarteSonde(b, fristMs));
    if (roh.hinweis)
        hinweise.push(`ohne Härtung: ${roh.hinweis}`);
    const { rahmen, hinweis } = await imVerstecktenRahmen(sandboxSonde, (b) => erwarteSonde(b, fristMs));
    if (hinweis)
        hinweise.push(hinweis);
    const tafelStart = performance.now();
    const { rahmen: tafel, hinweis: tafelHinweis } = await imVerstecktenRahmen(sandboxTafelSonde, (b) => erwarteSonde(b, fristMs, tafelStart));
    if (tafelHinweis)
        hinweise.push(`Tafel: ${tafelHinweis}`);
    const tafeln = await pruefeTafelWege().catch((e) => {
        hinweise.push(`Tafel-Wege: ${String(e)}`);
        return [];
    });
    await new Promise((r) => setTimeout(r, nachlaufMs));
    return { rahmen, rahmen_roh: roh.rahmen, tafel, hauptfenster, tafeln, hinweis: hinweise.length ? hinweise.join("; ") : null };
}
/** Collects the evidence and hands it to the shell, which writes the verdict and exits. */
export async function fuehreSandboxSelbsttestAus() {
    let nachweis;
    try {
        nachweis = await sammleNachweis();
    }
    catch (e) {
        nachweis = { rahmen: null, rahmen_roh: null, tafel: null, hauptfenster: null, tafeln: [], hinweis: `Fehler im Selbsttest: ${String(e)}` };
    }
    await meldeNachweis(nachweis);
}
const sendeAnHuelle = (nachweis) => invoke("selbsttest_melden", { nachweis });
/**
 * Hands the evidence to the shell. If that fails (most likely the shell rejects the payload),
 * the error is logged and sent once more as a bare `hinweis`, which the shell always accepts:
 * the verdict then names the cause instead of the watchdog reporting "nichts gemeldet".
 */
export async function meldeNachweis(nachweis, sende = sendeAnHuelle) {
    try {
        await sende(nachweis);
    }
    catch (e) {
        console.error("selbsttest_melden fehlgeschlagen:", e);
        const hinweis = [nachweis.hinweis, `selbsttest_melden fehlgeschlagen: ${String(e)}`]
            .filter(Boolean)
            .join("; ");
        try {
            await sende({ rahmen: null, rahmen_roh: null, tafel: null, hauptfenster: null, tafeln: [], hinweis });
        }
        catch (e2) {
            // Nothing left to tell the shell; its watchdog ends the run with exit code 2.
            console.error("selbsttest_melden auch ohne Bericht fehlgeschlagen:", e2);
        }
    }
}
