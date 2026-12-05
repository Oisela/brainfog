/** The core's message on the hard limit starts with this. */
export const BUDGET_STOPP = "Budget-Stopp";
const LEER = { stand: null, ansicht: null, angebot: null, live: null, zeile: null, stopp: false };
export function kosten(usd) {
    return `${usd.toFixed(2)} $`;
}
export function fehlerText(e) {
    if (typeof e === "string")
        return e;
    if (e instanceof Error)
        return e.message;
    return "Unbekannter Fehler.";
}
/** Earlier sessions matching a search, over the topic and the own core statement. */
export function filtereSitzungen(liste, suche) {
    const s = suche.trim().toLowerCase();
    if (!s)
        return [...liste];
    return liste.filter((z) => `${z.thema} ${z.kernaussage ?? ""}`.toLowerCase().includes(s));
}
/**
 * What happens next, in one sentence: there is always exactly one thing to do, and it is said
 * instead of guessed from the buttons. Nothing here decides anything, it reads what the core said.
 */
export function naechsterSchritt(a, z) {
    if (z.live !== null)
        return "Der Tutor schreibt. Danach bist du wieder dran.";
    if (z.stopp)
        return "Das Budget reicht nicht für den nächsten Aufruf. Die Sitzung bleibt gespeichert.";
    if (a.zug_offen)
        return "Der Tutor ist dran. Ein Klick holt seine Antwort, von allein passiert nichts.";
    const t = a.aufgabe;
    switch (a.phase) {
        case "probe":
            return "Beantworte seine Frage. Daraus macht er gleich deinen Plan.";
        case "plan":
            return "Lies den Plan. Passt er, leg los; sonst schreib, was du ändern willst.";
        case "schritt":
            return a.teil === "vorhersagen"
                ? "Sag voraus, was passiert. Es geht ums Vermuten, nicht ums Wissen."
                : "Beantworte die Kontrollfrage. Danach geht es zum nächsten Schritt.";
        case "rueckblick":
            return "Alle Schritte sind durch. Schreib die Kernaussage in deinen eigenen Worten auf.";
        case "ueben":
            if (!t || t.abgeschlossen)
                return a.modus === "begleiten" ? "Gib die Aufgabe ein, an der du sitzt." : "Hol dir die nächste Aufgabe.";
            return t.versuche === 0
                ? "Erst dein Versuch. Danach gibt es Hinweise und die Lösung."
                : "Versuch es noch einmal, oder nimm einen Hinweis oder die Lösung.";
        case "frage":
            return "Stell deine nächste Frage zur Quelle, oder beende die Sitzung.";
        case "ende":
            return a.seite_moeglich
                ? "Die Sitzung ist beendet. Auf Wunsch wird daraus eine Seite in deinen Notizen."
                : "Die Sitzung ist beendet.";
    }
}
/** Lessons that teach, not single tasks: only those are "a finished learning path". */
export function lernpfade(treffer) {
    return treffer.filter((t) => t.rolle === null);
}
/**
 * Drives the guided sessions of "Tutor". It holds no rules: what is locked, what is due and what the model
 * sees come from the core. Its one promise of its own: a paid turn only ever starts from a method
 * the view calls on a click (`starte`, `sende`, `versuch`, `hole`), never from loading or opening.
 */
export class GefuehrtSteuerung {
    api;
    z = LEER;
    lauscher = new Set();
    constructor(api) {
        this.api = api;
    }
    zustand = () => this.z;
    abonniere = (l) => {
        this.lauscher.add(l);
        return () => this.lauscher.delete(l);
    };
    laeuft() {
        return this.z.live !== null;
    }
    async lade() {
        try {
            this.setze({ stand: await this.api.stand() });
        }
        catch (e) {
            this.setze({ zeile: fehlerText(e) });
        }
    }
    /** Looks through the vault first: a finished learning path is offered before any money is spent. */
    async pruefe(wunsch) {
        if (!wunsch.thema.trim() || !this.z.stand?.bereit || this.laeuft() || this.z.liest)
            return;
        this.setze({ zeile: null, stopp: false, angebot: null });
        try {
            if (wunsch.modus === "quelle") {
                await this.frageZurQuelle(wunsch);
                return;
            }
            const treffer = await this.api.suche(wunsch.thema);
            // Practice has nothing to choose: found tasks simply are there to pick from.
            if (wunsch.modus === "ueben" || wunsch.modus === "begleiten" || lernpfade(treffer).length === 0) {
                await this.starte(wunsch, treffer);
                return;
            }
            this.setze({ angebot: { wunsch, treffer } });
        }
        catch (e) {
            this.setze({ zeile: fehlerText(e) });
        }
    }
    /** A source is read once, on the first question; the question itself is the first input. */
    async frageZurQuelle(wunsch) {
        let quelle = wunsch.quelle ?? null;
        if (!quelle) {
            this.setze({ zeile: "Wähl zuerst die Quelle aus." });
            return;
        }
        if (!quelle.mit_text) {
            this.setze({ liest: true });
            try {
                quelle = await this.api.quelleLesen(quelle.datei);
            }
            finally {
                this.setze({ liest: false });
            }
        }
        const neu = { ...wunsch, quelle };
        if (await this.oeffneNeue(neu, []))
            await this.sende(wunsch.thema, null);
    }
    angebotZu() {
        this.setze({ angebot: null });
    }
    /** The click that starts a session. Teaching begins with the first question at once. */
    async starte(wunsch, inhalte) {
        if ((await this.oeffneNeue(wunsch, inhalte)) && this.z.ansicht?.zug_offen)
            await this.zug("weiter");
    }
    async oeffneNeue(wunsch, inhalte) {
        if (!this.z.stand?.bereit || this.laeuft())
            return false;
        try {
            const ansicht = await this.api.start(wunsch, inhalte.map((t) => t.lektion));
            this.setze({ ansicht, angebot: null, zeile: null, stopp: false });
            return true;
        }
        catch (e) {
            this.setze({ zeile: fehlerText(e) });
            return false;
        }
    }
    /** What the tutor is told about the learner, for the view. A help on top: it may fail. */
    async gehirnbild() {
        const id = this.z.ansicht?.id;
        if (!id)
            return null;
        try {
            return await this.api.gehirnbild(id);
        }
        catch {
            return null;
        }
    }
    /** An earlier session as it was left. Calls nothing, even if a turn is due. */
    async oeffne(id) {
        try {
            this.setze({ ansicht: await this.api.laden(id), angebot: null, zeile: null, stopp: false });
            return true;
        }
        catch (e) {
            this.setze({ zeile: fehlerText(e) });
            return false;
        }
    }
    /** The session left open on this device. It may be gone (another vault): then simply none. */
    async oeffneGemerkte(id) {
        const ok = await this.oeffne(id);
        if (!ok)
            this.setze({ zeile: null });
        return ok;
    }
    /** Back to the start; the session stays in the log. */
    async schliesse() {
        this.setze({ ansicht: null, angebot: null, zeile: null, stopp: false });
        await this.lade();
    }
    /** The learner's text goes into the log first, so a failed turn loses nothing. */
    async sende(text, sicherheit, weissNicht = false) {
        const ok = await this.aktion({ art: "eingabe", text, sicherheit, weiss_nicht: weissNicht });
        if (ok)
            await this.zug("weiter");
        return ok;
    }
    async versuch(text, sicherheit, weissNicht = false) {
        const ok = await this.aktion({ art: "versuch", text, sicherheit, weiss_nicht: weissNicht });
        // "Weiß ich nicht" opens the ladder and costs no call.
        if (ok && this.z.ansicht?.zug_offen)
            await this.zug("weiter");
        return ok;
    }
    async planOk() {
        if ((await this.aktion({ art: "plan_ok" })) && this.z.ansicht?.zug_offen)
            await this.zug("weiter");
    }
    /** Writes one event without the model: hint, solution, task from the vault, the end. */
    async aktion(aktion) {
        const id = this.z.ansicht?.id;
        if (!id || this.laeuft())
            return false;
        try {
            this.setze({ ansicht: await this.api.aktion(id, aktion), zeile: null });
            return true;
        }
        catch (e) {
            this.setze({ zeile: fehlerText(e) });
            return false;
        }
    }
    /** "Abbrechen" while a turn runs on the subscription: ends the process, the slot is free again. */
    abbrechen() {
        if (this.laeuft() && this.z.stand?.abbrechbar)
            void this.api.abbrechen().catch(() => { });
    }
    /** The tutor's due answer, a task, a hint, the proposals or the page: always the learner's click. */
    async hole(art) {
        await this.zug(art);
    }
    async zug(art) {
        const id = this.z.ansicht?.id;
        if (!id || this.laeuft())
            return;
        // The learner may close the session or open another while the tutor writes: the answer then
        // stays in the log of its own session and must not take over the view.
        const dabei = () => this.z.ansicht?.id === id;
        this.setze({ live: "", zeile: null, stopp: false, meldung: null });
        try {
            const { antwort, ansicht, verbindung, meldung } = await this.api.zug(id, art, (t) => {
                if (this.z.live !== null && dabei())
                    this.setze({ live: this.z.live + t });
            });
            if (!dabei())
                return this.setze({ live: null });
            const zeile = antwort.abgelehnt
                ? "Der Tutor hat das abgelehnt. Formuliere es anders oder frag noch einmal."
                : antwort.warnungen[0] ?? null;
            this.setze({ ansicht, live: null, zeile, verbindung: verbindung ?? null, meldung: meldung ?? null });
        }
        catch (e) {
            if (!dabei())
                return this.setze({ live: null });
            const zeile = fehlerText(e);
            this.setze({ live: null, zeile, stopp: zeile.startsWith(BUDGET_STOPP) });
            // The input is in the log: the view shows it with the way to try again.
            await this.nachladen(id);
        }
    }
    async nachladen(id) {
        try {
            const ansicht = await this.api.laden(id);
            if (this.z.ansicht?.id === id)
                this.setze({ ansicht });
        }
        catch {
            // The line above already says what went wrong.
        }
        await this.lade();
    }
    setze(teil) {
        this.z = { ...this.z, ...teil };
        for (const l of this.lauscher)
            l();
    }
}
