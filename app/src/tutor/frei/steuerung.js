import { protokolliere } from "../../brett/api";
import { lesezeit } from "../../brett/block";
import { chat } from "../../brett/chat";
import { tempo } from "../../brett/tempo";
import { tauriFreiApi, } from "./api";
const LEER = { stand: null, frage: null, live: null, karten: [], vorhaben: [], blatt: null, zeile: null };
function text(e) {
    if (typeof e === "string")
        return e;
    if (e instanceof Error)
        return e.message;
    return "Unbekannter Fehler.";
}
function grau(grund) {
    return { bereit: false, grund, budget: null, verlauf: [], laeuft: false };
}
/**
 * Drives the free tutor. One per app: the panel and the page show the same talk. It holds no rules:
 * what the tutor may reach and what goes on a card is decided behind the shell, and what waits for
 * a click stays there too, so here there are only IDs to say yes or no to.
 */
export class FreiSteuerung {
    api;
    z = LEER;
    lauscher = new Set();
    /** Counts the questions: one cut off by the next leaves the state to that one. */
    lauf = 0;
    constructor(api) {
        this.api = api;
    }
    zustand = () => this.z;
    /** How many questions were asked so far: what the whiteboard said before the last one is older. */
    runde = () => this.lauf;
    /**
     * The round in which he stopped the tutor himself, `null` if he did not (0.8.11, B6): leaving the
     * board clears `angehalten` (BrettAbspielen), the Tutor page sets it again from this. Only his own
     * stop, set by the button: a pause of ours (a question in between, the voice) lets go by itself.
     */
    gestoppt = null;
    abonniere = (l) => {
        this.lauscher.add(l);
        return () => this.lauscher.delete(l);
    };
    async lade() {
        try {
            this.setze({ stand: await this.api.stand() });
        }
        catch (e) {
            this.setze({ stand: grau(text(e)) });
        }
    }
    liveAntwort(karten, vorhaben) {
        this.setze({ karten, vorhaben: [...this.z.vorhaben, ...vorhaben] });
        void this.lade();
    }
    laeuft() {
        return this.z.frage !== null || this.z.blatt?.art === "liest";
    }
    /** `ruf` asks in place of the free question, with the same window: "Weiter" of a lesson (0.7, A5). */
    async frage(eingabe, kontext, ruf = (f, k, s) => this.api.frage(f, k, s)) {
        const frage = eingabe.trim();
        if (!frage || this.z.blatt?.art === "liest" || !this.z.stand?.bereit)
            return false;
        // Sent into a running round (0.6, K3): the shell ends that round, the tutor answers and goes on
        // from there by himself. What plays on the whiteboard stands still until he has answered.
        // A block still plays after its round is over, with the Abo for a long time (test finding 4):
        // a question then is one in between too. The shell knows only rounds, so that line is written here.
        const spielt = chat.zustand().spielt;
        const dazwischen = this.z.frage !== null || spielt !== null;
        if (dazwischen)
            chat.setze({ angehalten: true });
        if (this.z.frage === null && spielt)
            void protokolliere({ art: "wb_unterbrochen", ...spielt }).catch(() => { });
        const lauf = ++this.lauf;
        // The answer to a question in between, so it stands its reading time before the board goes on.
        let antwort = "";
        this.setze({ frage, live: "", karten: [], zeile: null, meldung: null });
        try {
            const a = await ruf(frage, kontext, (t) => {
                if (this.lauf === lauf)
                    this.setze({ live: (this.z.live ?? "") + t });
            });
            if (this.lauf !== lauf) {
                // Answered just before it was cut off: what it proposed still waits for its click.
                this.setze({ vorhaben: [...this.z.vorhaben, ...a.vorhaben] });
                return true;
            }
            antwort = a.text;
            const stand = this.z.stand && { ...this.z.stand, verlauf: [...this.z.stand.verlauf, { frage, antwort: a.text }] };
            this.setze({
                frage: null,
                live: null,
                stand,
                karten: a.karten,
                vorhaben: [...this.z.vorhaben, ...a.vorhaben],
                zeile: a.abgelehnt ? "Der Tutor möchte darauf nicht antworten." : (a.warnungen[0] ?? null),
                hinweis: !a.abgelehnt,
                meldung: a.meldung ?? null,
            });
            await this.lade();
            return true;
        }
        catch (e) {
            // The one cut off says nothing: its successor is on screen.
            if (this.lauf !== lauf)
                return true;
            this.setze({ frage: null, live: null, zeile: text(e) });
            await this.lade();
            return false;
        }
        finally {
            // Not at once (N4): the next step would take the bar before the answer could be read.
            const weiter = () => this.lauf === lauf && chat.setze({ angehalten: false });
            if (dazwischen && antwort)
                setTimeout(weiter, lesezeit(antwort, tempo.wert()));
            else if (dazwischen)
                weiter();
        }
    }
    /** The question in flight ends with its own calm line. */
    abbrechen() {
        if (this.z.frage !== null)
            void this.api.abbrechen().catch(() => { });
    }
    async leeren() {
        if (this.laeuft())
            return;
        try {
            await this.api.leeren();
        }
        catch (e) {
            this.setze({ zeile: text(e) });
            return;
        }
        await this.frisch();
    }
    /** An earlier chat, to read and go on with. Calls no model. */
    async oeffnen(id) {
        if (this.laeuft())
            return false;
        try {
            await this.api.oeffnen(id);
        }
        catch (e) {
            this.setze({ zeile: text(e) });
            return false;
        }
        await this.frisch();
        return true;
    }
    async loeschen(id) {
        if (this.laeuft())
            return;
        try {
            await this.api.loeschen(id);
            await this.lade();
        }
        catch (e) {
            this.setze({ zeile: text(e) });
        }
    }
    /** Cards and proposals belong to the talk they came from. */
    async frisch() {
        this.setze({ karten: [], vorhaben: [], blatt: null, zeile: null });
        await this.lade();
    }
    async vorhabenAusfuehren(id) {
        try {
            await this.api.vorhabenAusfuehren(id);
            this.setze({ vorhaben: this.z.vorhaben.filter((v) => v.id !== id), zeile: "Liegt im Eingang.", hinweis: true });
        }
        catch (e) {
            this.setze({ zeile: text(e) });
        }
    }
    async vorhabenVerwerfen(id) {
        this.setze({ vorhaben: this.z.vorhaben.filter((v) => v.id !== id) });
        await this.api.vorhabenVerwerfen(id).catch(() => { });
    }
    /** The file is in; reading it may take a moment, and the call only starts with text or pictures. */
    async blattGeben(name, lesen) {
        if (this.laeuft())
            return;
        this.setze({ blatt: { art: "liest", name }, zeile: null });
        try {
            const gelesen = await this.api.blattLesen(await lesen());
            this.setze({ blatt: { art: "vorschau", gelesen }, zeile: gelesen.warnungen[0] ?? null, hinweis: true });
        }
        catch (e) {
            this.setze({ blatt: null, zeile: text(e) });
        }
        await this.lade();
    }
    async blattEintragen(wahl) {
        const b = this.z.blatt;
        if (b?.art !== "vorschau")
            return;
        try {
            const ergebnis = await this.api.blattEintragen(b.gelesen.schluessel, wahl);
            this.setze({ blatt: { art: "fertig", ergebnis, titel: wahl.titel }, zeile: null });
        }
        catch (e) {
            this.setze({ zeile: text(e) });
        }
    }
    blattZu() {
        this.setze({ blatt: null });
    }
    setze(teil) {
        // A new line is a failure unless its setter says otherwise.
        this.z = { ...this.z, ...("zeile" in teil ? { hinweis: false } : {}), ...teil };
        for (const l of this.lauscher)
            l();
    }
}
export const freiSteuerung = new FreiSteuerung(tauriFreiApi);
