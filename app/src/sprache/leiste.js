import { chat, meldeSprecher, spricht } from "../brett/chat";
import { lies, schreib } from "../einstellungen/speicher";
import { trenneWerkzeuge } from "../tutor/TutorAntwort";
import { gemerkteRegeln, stimmeSprecher } from "./live";
export const VORLESEN_KEY = "lern.vorlesen";
/**
 * An answer as speakable text: no tool lines, no Markdown marks. While it streams (`laeuft`) a
 * tool line may stand there half written; it is left out like a whole one.
 */
// shortcut: a formula `$…$` in a plain answer is read as it stands; strip it once he hears it.
const sprechbar = (antwort, laeuft = false) => trenneWerkzeuge(laeuft ? antwort.replace(/(^|\n)\*Werkzeug[^\n]*$/, "$1") : antwort).text.replace(/[*#`_]/g, "");
/**
 * The finished sentences of a text and what is left (LF1): each goes to the voice as soon as it
 * stands, so the first word comes before the answer is done. A sentence ends at `.`, `!`, `?` or
 * `…` before a space, or at a line break. A word of up to three letters before the point ("z.",
 * "B.", "1.", "ca.") does not end one, and neither does a piece shorter than [`KURZ`]: each call
 * costs the voice a fresh start.
 */
export function saetze(text) {
    const fertig = [];
    let start = 0;
    for (const m of text.matchAll(/[.!?…]+(?=\s)|\n+/g)) {
        const ende = m.index + m[0].length;
        if (m[0][0] === "." && /(^|\s)\S{1,3}$/.test(text.slice(start, m.index + 1)))
            continue;
        const satz = text.slice(start, ende).trim();
        if (satz.length < KURZ)
            continue;
        fertig.push(satz);
        start = ende;
    }
    return { fertig, rest: text.slice(start).trim() };
}
const KURZ = 12;
/**
 * The voice buttons of the tutor bar (0.6.5, S5a): "Vorlesen" on or off, remembered over a restart,
 * and the live mode beside dictation. Dictation and the live mode share the one microphone, so
 * dictation switches the live mode off. A step of the whiteboard is spoken through `spricht`; an
 * answer without a block has no step, so it is read here once the round is over.
 */
export function neueLeiste({ api, live, aufnahme, steuerung: start }) {
    let z = { vorlesen: lies(VORLESEN_KEY) === "an", fehler: null, pausiert: false };
    const hoerer = new Set();
    const stimme = stimmeSprecher(api, () => null);
    // Each sentence asks the voice anew (test 29. 11.: the keychain failed on every one), so a failure
    // is said once per cause; it comes again only after the voice worked or "Vorlesen" was switched on.
    let gesagt = null;
    const sprecher = (satz, ende) => stimme(satz, ende).then(() => {
        gesagt = null;
        if (z.fehler)
            setze({ fehler: null });
    }, (e) => {
        const text = String(e);
        if (text !== gesagt) {
            gesagt = text;
            setze({ fehler: text });
        }
        throw e;
    });
    function setze(neu) {
        z = { ...z, ...neu };
        for (const f of hoerer)
            f();
    }
    // The live mode signs its own voice on and off; outside it "Vorlesen" decides.
    const melde = () => {
        if (!live.zustand().an)
            meldeSprecher(z.vorlesen ? sprecher : null);
    };
    melde();
    live.abonniere(melde);
    aufnahme.abonniere(() => {
        const hoert = aufnahme.zustand().phase === "hoert";
        if (hoert && live.zustand().an)
            void live.aus();
        if (hoert)
            chat.setze({ stimme: "nimmt_auf" });
        else if (chat.zustand().stimme === "nimmt_auf" && !live.zustand().an)
            chat.setze({ stimme: null });
    });
    let runde = null;
    let lesen = null;
    let angehalten = chat.zustand().angehalten;
    chat.abonniere(() => {
        const c = chat.zustand();
        if (runde && c.spielt && c.spielt.block !== runde.block)
            runde.neu = true;
        // Only the press of "Anhalten" or learner speaking into the tutor: drop remaining sentences.
        if ((c.angehalten && !angehalten) || c.stimme === "nimmt_auf")
            lesen?.abort();
        angehalten = c.angehalten;
        // A pause ends with the voice: a stopped or cut off sentence leaves nothing to go on with.
        if (z.pausiert && c.stimme !== "spricht")
            setze({ pausiert: false });
    });
    /** Sentences one after another; a new block of the board or "Anhalten" drops what is left. */
    function sage(r, liste) {
        for (const satz of liste) {
            const signal = (r.lesen ??= lesen = new AbortController()).signal;
            // Only the sentence right behind the playing one is pre-synthesized: every pre-synthesis
            // is paid for, and a dropped one would be paid for twice.
            const vorladen = (n) => {
                if (r.neu || signal.aborted || r.vorgeladen.has(n))
                    return;
                r.vorgeladen.add(n);
                void api.vorladen?.(n).catch(() => { });
            };
            if (r.kette) {
                r.offen.push(satz);
                if (r.offen.length === 1)
                    vorladen(satz);
            }
            const los = () => {
                if (r.neu || signal.aborted)
                    return undefined;
                if (r.offen[0] === satz)
                    r.offen.shift();
                if (r.offen[0])
                    vorladen(r.offen[0]);
                return spricht(satz, signal);
            };
            const p = r.kette ? r.kette.then(los) : Promise.resolve(los());
            r.kette = p;
            void p.then(() => {
                if (r.kette === p)
                    r.kette = null;
            });
        }
    }
    const vorlesen = () => z.vorlesen || live.zustand().an;
    let steuerung = start;
    const beobachte = () => {
        const s = steuerung.zustand();
        const verlauf = s.stand?.verlauf ?? [];
        if (s.frage !== null && (!runde || runde.frage !== s.frage)) {
            lesen?.abort();
            const block = chat.zustand().spielt?.block ?? null;
            runde = {
                frage: s.frage,
                laenge: verlauf.length,
                block,
                neu: false,
                gesagt: 0,
                lesen: null,
                kette: null,
                vorgeladen: new Set(),
                offen: [],
            };
        }
        const r = runde;
        if (!r)
            return;
        if (s.frage !== null) {
            if (!s.live || r.neu || !vorlesen())
                return;
            const neu = saetze(sprechbar(s.live, true)).fertig.slice(r.gesagt);
            r.gesagt += neu.length;
            sage(r, neu);
            return;
        }
        runde = null;
        const text = verlauf.length > r.laenge ? sprechbar(verlauf.at(-1).antwort) : "";
        if (!text || r.neu || !vorlesen())
            return;
        const { fertig, rest } = saetze(text);
        sage(r, [...fertig.slice(r.gesagt), ...(rest ? [rest] : [])]);
    };
    let ab = steuerung.abonniere(beobachte);
    const wechsle = (s) => {
        ab();
        runde = null;
        steuerung = s;
        ab = s.abonniere(beobachte);
    };
    let knoepfe = 0;
    return {
        zustand: () => z,
        abonniere: (f) => {
            hoerer.add(f);
            return () => hoerer.delete(f);
        },
        schalteVorlesen() {
            const an = !z.vorlesen;
            schreib(VORLESEN_KEY, an ? "an" : "aus");
            if (an)
                gesagt = null;
            setze({ vorlesen: an, fehler: null });
            melde();
            if (!an && !live.zustand().an) {
                lesen?.abort();
                void api.still().catch(() => { });
            }
        },
        /** Holds the voice read aloud where it is, or goes on from the same word (VP1). */
        pausiere() {
            const an = !z.pausiert;
            setze({ pausiert: an });
            void api.pause?.(an).catch(() => { });
        },
        /** Stops an answer read aloud (Dateien, 0.8.13): without a board there is nothing to go on with. */
        schweige() {
            lesen?.abort();
            void api.still().catch(() => { });
        },
        vergissFehler() {
            if (z.fehler)
                setze({ fehler: null });
        },
        /** The talk that gets what he says now (the column of a lesson); gives back how to return. */
        nimm(s) {
            const vorher = steuerung;
            wechsle(s);
            return () => wechsle(vorher);
        },
        /** A live button is on screen; gives back its leaving. Without any, live mode could not be turned off. */
        zeige() {
            knoepfe++;
            return () => {
                knoepfe--;
                // Later: a bar that takes over shows its button only after the other one left.
                setTimeout(() => {
                    if (!knoepfe && live.zustand().an)
                        void live.aus();
                });
            };
        },
        async schalteLive() {
            if (live.zustand().an)
                return live.aus();
            if (aufnahme.zustand().phase !== "ruhe")
                return;
            await live.ein(gemerkteRegeln());
        },
    };
}
