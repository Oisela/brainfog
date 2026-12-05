import { Channel, invoke } from "@tauri-apps/api/core";
import { chat, meldeSprecher } from "../brett/chat";
import { lies, schreib } from "../einstellungen/speicher";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { sendeAnTutor } from "../tutor/anfrage";
import { gemerkterHoerenWeg, gemerkteFachwoerter } from "./api";
export const GESPRAECHSWEG_KEY = "lern.gespraechsweg";
export const gemerkterGespraechsweg = () => lies(GESPRAECHSWEG_KEY) === "gemini_live" ? "gemini_live" : "kette";
export const merkeGespraechsweg = (weg) => schreib(GESPRAECHSWEG_KEY, weg);
/** The way as the settings name it, so the live button says which voice comes. */
export const GESPRAECHSWEG_TITEL = { kette: "Kette", gemini_live: "Gemini Live" };
export const LIVE_REGELN_KEY = "lern.liveRegeln";
/** "Kurze Rückmeldung beim Nachdenken" (LF1): on unless he switched it off. */
export const QUITTUNG_KEY = "lern.liveQuittung";
/**
 * What the voice says when the answer keeps him waiting (LF1, der Nutzer 2. 12.: "er ist einfach
 * still"). Fixed in the code, not from the model, so it costs no turn and comes at once.
 */
export const QUITTUNGEN = ["Mhm, okay.", "Ja, Moment.", "Gute Frage, ich schau kurz.", "Okay, ich bereite das vor."];
/** Without a word from the tutor this long after his sentence ended, the voice acknowledges it. */
export const QUITTUNG_NACH_MS = 1200;
export const quittungAn = () => lies(QUITTUNG_KEY) !== "aus";
export const merkeQuittung = (an) => schreib(QUITTUNG_KEY, an ? "an" : "aus");
// Copy of `GEMINI_STIMMEN` in crates/lern-ki-http/src/gemini_live.rs; change both together. The shell ignores a name that is not in its list.
export const GEMINI_STIMMEN = [
    "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe",
    "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi",
    "Laomedeia", "Achernar", "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird",
    "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
];
// Copy of `Regeln::default` in crates/lern-sprache/src/live.rs; change both together.
export const STANDARD_REGELN = {
    geduld: "normal",
    woerter: ["weil", "aber", "und", "also"],
    aus_nach_s: 300,
    unterbrechen: "normal",
    unterbrechen_erlaubt: true,
};
/** Stored live rules on this device, or `null` when missing or unreadable so the core keeps its defaults. */
export function gemerkteRegeln() {
    const roh = lies(LIVE_REGELN_KEY);
    if (!roh)
        return null;
    try {
        const wert = JSON.parse(roh);
        if (!wert || typeof wert !== "object" || Array.isArray(wert))
            return null;
        const obj = wert;
        const r = {};
        if (obj.geduld === "ungeduldig" || obj.geduld === "normal" || obj.geduld === "geduldig")
            r.geduld = obj.geduld;
        if (Array.isArray(obj.woerter) && obj.woerter.every((w) => typeof w === "string"))
            r.woerter = obj.woerter;
        if (typeof obj.aus_nach_s === "number" && Number.isFinite(obj.aus_nach_s) && obj.aus_nach_s >= 1) {
            r.aus_nach_s = obj.aus_nach_s;
        }
        if (obj.unterbrechen === "leicht" || obj.unterbrechen === "normal" || obj.unterbrechen === "schwer") {
            r.unterbrechen = obj.unterbrechen;
        }
        if (typeof obj.unterbrechen_erlaubt === "boolean") {
            r.unterbrechen_erlaubt = obj.unterbrechen_erlaubt;
        }
        if (typeof obj.gemini_stimme === "string" && GEMINI_STIMMEN.includes(obj.gemini_stimme)) {
            r.gemini_stimme = obj.gemini_stimme;
        }
        return Object.keys(r).length > 0 ? r : null;
    }
    catch {
        return null;
    }
}
export function merkeRegeln(r) {
    schreib(LIVE_REGELN_KEY, JSON.stringify(r));
}
export const tauriLiveApi = {
    start: (regeln, melde, gespraechsweg) => {
        const kanal = new Channel();
        kanal.onmessage = melde;
        if (gespraechsweg === "gemini_live") {
            const turn = new Channel();
            turn.onmessage = ({ karten, vorhaben }) => freiSteuerung.liveAntwort(karten, vorhaben);
            return invoke("gemini_live_start", { regeln, kanal, turn });
        }
        return invoke("live_start", { regeln, weg: gemerkterHoerenWeg(), fachwoerter: gemerkteFachwoerter(), kanal });
    },
    stopp: () => invoke("live_stopp"),
    sprich: (satz, seitMs, istQuittung) => invoke("stimme_sprich", { satz, seitMs, istQuittung }),
    still: () => invoke("stimme_still"),
    pause: (an) => invoke("stimme_pause", { an }),
    vorbereiten: (saetze) => invoke("stimme_vorbereiten", { saetze }),
    vorladen: (satz) => invoke("stimme_vorladen", { satz }),
};
const AUS = { an: false, grund: null, teil: null, hinweis: null, fehler: null };
const NIEMAND = "Der Tutor ist hier gerade nicht da.";
/**
 * Said when the silence switched it off (LW1, 4. 12.): without it he kept talking while the board
 * read on with the voice of "Vorlesen", and the next press brought back the set way as a surprise.
 */
export const AUS_NACH_STILLE = "Live-Modus aus: lange nichts gehört.";
/**
 * The voice as the `Sprecher` of the whiteboard (`meldeSprecher` in brett/chat.ts): a step waits
 * until its sentence is said, and a step cut off stops the voice. The sign shows "spricht" meanwhile.
 */
export function stimmeSprecher(api, danach) {
    return (satz, ende) => {
        if (ende?.aborted)
            return Promise.resolve();
        const still = () => void api.still().catch(() => { });
        ende?.addEventListener("abort", still);
        chat.setze({ stimme: "spricht" });
        return api.sprich(satz).finally(() => {
            ende?.removeEventListener("abort", still);
            if (chat.zustand().stimme === "spricht")
                chat.setze({ stimme: danach() });
        });
    };
}
/**
 * The live mode (0.6.5): once on, he is heard all the time and the tutor's sentences are spoken.
 * When and whether he is done the shell decides by its rules; here he talks into the tutor like a
 * question in between (0.6): the board stops at once, the question goes to the tutor, and
 * `freiSteuerung.frage` lets the board go on after the answer. The buttons come with S5a.
 */
export function neuerLive(api = tauriLiveApi, senden = (text) => sendeAnTutor({ aktion: "weiter", text })) {
    let z = AUS;
    let chain = true;
    /** The board was halted by us, so ours to let go when it was only noise. */
    let angehalten = false;
    const hoerer = new Set();
    // When his last sentence ended: the shell logs the time to the acknowledgement and to the answer's first sound.
    let satzende = null;
    const seit = (satz) => {
        const ms = satzende === null ? undefined : Math.round(performance.now() - satzende);
        if (!QUITTUNGEN.includes(satz))
            satzende = null;
        return ms;
    };
    const stimme = stimmeSprecher({
        ...api,
        sprich: (satz) => QUITTUNGEN.includes(satz) ? api.sprich(satz, seit(satz), true) : api.sprich(satz, seit(satz)),
    }, () => (z.an ? "hoert" : null));
    let warte = null;
    let quittung = null;
    let zuletzt = -1;
    const keineQuittung = () => {
        if (warte !== null)
            clearTimeout(warte);
        warte = null;
    };
    function quittiere() {
        warte = null;
        // Never the same twice in a row.
        let i = Math.floor(Math.random() * (QUITTUNGEN.length - (zuletzt < 0 ? 0 : 1)));
        if (zuletzt >= 0 && i >= zuletzt)
            i++;
        zuletzt = i;
        const q = stimme(QUITTUNGEN[i]).catch(() => { });
        quittung = q.finally(() => {
            if (quittung === q)
                quittung = null;
        });
    }
    // The answer's first word ends the wait; one that comes during the acknowledgement plays right behind it.
    const sprecher = (satz, ende) => {
        keineQuittung();
        return quittung ? quittung.then(() => stimme(satz, ende)) : stimme(satz, ende);
    };
    function setze(neu) {
        z = { ...z, ...neu };
        for (const f of hoerer)
            f();
    }
    function loslassen() {
        if (angehalten)
            chat.setze({ angehalten: false });
        angehalten = false;
    }
    function beende(grund, fehler = null) {
        keineQuittung();
        loslassen();
        meldeSprecher(null);
        chat.setze({ stimme: null });
        setze({ an: false, grund, teil: null, fehler });
    }
    function melde(m) {
        if (!z.an)
            return;
        switch (m.art) {
            case "beginnt":
                keineQuittung();
                quittung = null;
                setze({ teil: null });
                chat.setze({ stimme: "nimmt_auf" });
                if (chat.zustand().spielt && !chat.zustand().angehalten) {
                    chat.setze({ angehalten: true });
                    angehalten = true;
                }
                break;
            case "teil":
                setze({ teil: m.text || null });
                break;
            case "gehoert":
                // Only the ear of the chain reports a finished turn: Gemini Live fell back to it (0.8.15
                // bug: the answers stood there as text and were read only after the live mode was off).
                // ElevenLabs is not out for that, so it speaks; a failing voice leaves the text alone.
                if (!chain) {
                    chain = true;
                    meldeSprecher(sprecher);
                }
                setze({ teil: null });
                chat.setze({ stimme: "hoert" });
                if (senden(m.text)) {
                    angehalten = false;
                    satzende = performance.now();
                    keineQuittung();
                    if (chain && quittungAn())
                        warte = setTimeout(quittiere, QUITTUNG_NACH_MS);
                }
                else {
                    loslassen();
                    setze({ fehler: NIEMAND });
                }
                break;
            case "nichts":
                setze({ teil: null });
                chat.setze({ stimme: "hoert" });
                loslassen();
                break;
            case "hinweis":
                setze({ hinweis: m.text });
                break;
            case "aus":
                beende("stille");
                setze({ hinweis: AUS_NACH_STILLE });
                break;
            case "fehler":
                beende("fehler", m.text);
                break;
        }
    }
    return {
        zustand: () => z,
        abonniere: (f) => {
            hoerer.add(f);
            return () => hoerer.delete(f);
        },
        async ein(regeln = null) {
            if (z.an)
                return;
            setze({ an: true, grund: null, teil: null, hinweis: null, fehler: null });
            // In the live mode reading aloud is always on.
            const weg = gemerkterGespraechsweg();
            chain = weg === "kette";
            meldeSprecher(chain ? sprecher : null);
            chat.setze({ stimme: "hoert" });
            try {
                await api.start(regeln, melde, weg);
                if (chain && quittungAn())
                    void api.vorbereiten?.(QUITTUNGEN).catch(() => { });
            }
            catch (e) {
                beende("fehler", String(e));
            }
        },
        vergissFehler() {
            if (z.fehler)
                setze({ fehler: null });
        },
        async aus() {
            if (!z.an)
                return;
            beende("knopf");
            await api.stopp().catch(() => { });
        },
    };
}
export const liveModus = neuerLive();
