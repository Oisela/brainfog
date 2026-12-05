import { tauriAufnahmeApi } from "./api";
/** The shell's limit (`MAX_SEKUNDEN`): stopping here keeps the end of what was said. */
export const MAX_MS = 600_000;
/** How long a dictation error stays visible before clearing on its own (0.8, F5, point 6). */
const FEHLER_MS = 6000;
const RUHE = { phase: "ruhe", besitzer: null, stand: null, teil: null, hinweis: null, fehler: null };
/** How the shell says that the model is missing (`OHNE_MODELL` in src-tauri/src/sprache.rs). */
export function fehltModell(text) {
    return text.includes("Das Sprachmodell fehlt");
}
/**
 * The one recording of the app: there is one microphone, so any number of buttons share this.
 * The audio itself stays in the shell, here is only who records and how far it is.
 */
export function neueAufnahme(api = tauriAufnahmeApi) {
    let z = RUHE;
    // Who waits for the shell to start, and whether he left while waiting.
    let beginnt = null;
    let verlassen = false;
    let abnehmer = null;
    let uhr;
    let fehlerUhr;
    const hoerer = new Set();
    function setze(neu) {
        z = { ...z, ...neu };
        for (const f of hoerer)
            f();
    }
    function zeigeFehler(besitzer, text, basis = {}) {
        clearTimeout(fehlerUhr);
        setze({ ...basis, fehler: { besitzer, text }, hinweis: null, teil: null });
        fehlerUhr = setTimeout(() => {
            if (z.fehler?.besitzer === besitzer && z.fehler.text === text)
                setze({ fehler: null });
        }, FEHLER_MS);
    }
    async function starte(besitzer, onText) {
        if (z.phase !== "ruhe" || beginnt !== null)
            return;
        beginnt = besitzer;
        verlassen = false;
        abnehmer = onText;
        clearTimeout(fehlerUhr);
        setze({ fehler: null, hinweis: null, teil: null });
        const melde = (m) => {
            if (beginnt !== besitzer && z.besitzer !== besitzer)
                return;
            if (m.art === "teil")
                setze({ teil: m.text || null });
            else if (m.art === "hinweis")
                setze({ hinweis: { besitzer, text: m.text } });
        };
        try {
            await api.start(melde);
            if (verlassen) {
                // Its button is gone: nobody could end this recording, it would run to the limit.
                abnehmer = null;
                await api.abbruch().catch(() => { });
                return;
            }
            setze({ phase: "hoert", besitzer });
            uhr = setTimeout(() => void beende(), MAX_MS);
        }
        catch (e) {
            abnehmer = null;
            zeigeFehler(besitzer, String(e));
        }
        finally {
            beginnt = null;
        }
    }
    async function beende() {
        if (z.phase !== "hoert")
            return;
        clearTimeout(uhr);
        const besitzer = z.besitzer ?? "";
        setze({ phase: "schreibt", stand: null, teil: null });
        try {
            const text = await api.stopp((fertig, gesamt) => setze({ stand: { fertig, gesamt } }));
            const onText = abnehmer;
            abnehmer = null;
            setze({ ...RUHE, hinweis: z.hinweis, fehler: null });
            onText?.(text);
        }
        catch (e) {
            abnehmer = null;
            // The shell is done with the recording, whatever went wrong.
            zeigeFehler(besitzer, String(e), RUHE);
        }
    }
    function breche(besitzer) {
        if (beginnt === besitzer)
            verlassen = true;
        if (z.besitzer !== besitzer)
            return;
        if (z.phase === "hoert") {
            clearTimeout(uhr);
            abnehmer = null;
            void api.abbruch().catch(() => { });
            setze(RUHE);
        }
        else if (z.phase === "schreibt") {
            // The model finishes on its own; only nobody takes the text anymore.
            abnehmer = null;
        }
    }
    return {
        zustand: () => z,
        abonniere: (f) => {
            hoerer.add(f);
            return () => hoerer.delete(f);
        },
        starte,
        beende,
        breche,
        umschalte: async (besitzer, onText) => {
            if (z.phase === "ruhe")
                await starte(besitzer, onText);
            else if (z.phase === "hoert" && z.besitzer === besitzer)
                await beende();
        },
        // Called on every key in Hans' field: only an error is cleared, a running dictation's hint stays.
        vergissFehler: () => {
            if (!z.fehler)
                return;
            clearTimeout(fehlerUhr);
            setze({ fehler: null });
        },
    };
}
export const sprachAufnahme = neueAufnahme();
