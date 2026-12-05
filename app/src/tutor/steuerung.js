const LEER = { stand: null, frage: null, live: null, angebot: null, applet: null, zeile: null };
/**
 * Drives the tutor panel. It holds no rules: whether the panel is grey, the cut after three
 * sentences and which tool may offer what come from the core. Turns run one after another
 * (the budget check in the core is not atomic), so a question while one is running is ignored.
 */
export class TutorSteuerung {
    api;
    z = LEER;
    lauscher = new Set();
    nr = 0;
    constructor(api) {
        this.api = api;
    }
    zustand = () => this.z;
    abonniere = (l) => {
        this.lauscher.add(l);
        return () => this.lauscher.delete(l);
    };
    /** Fresh state from the core, e.g. after a key was set or a new lesson started. */
    async lade() {
        const nr = ++this.nr;
        try {
            const stand = await this.api.stand();
            if (nr === this.nr)
                this.setze({ stand });
        }
        catch (e) {
            if (nr === this.nr)
                this.setze({ stand: grau(text(e)) });
        }
    }
    /** A new lesson: offers and an open applet belonged to the old one. */
    neueLektion() {
        this.setze({ angebot: null, applet: null, zeile: null });
        return this.lade();
    }
    laeuft() {
        return this.z.frage !== null;
    }
    /** Asks one question. Only the text goes out; the core adds what the learner sees. */
    async frage(eingabe) {
        const frage = eingabe.trim();
        if (!frage || this.laeuft() || !this.z.stand?.bereit)
            return false;
        this.setze({ frage, live: "", angebot: null, applet: null, zeile: null, meldung: null });
        try {
            const a = await this.api.frage(frage, (t) => {
                if (this.z.frage === frage)
                    this.setze({ live: (this.z.live ?? "") + t });
            });
            const angebot = a.hinweis_angeboten !== null || a.applet_angeboten !== null
                ? { hinweis: a.hinweis_angeboten, applet: a.applet_angeboten }
                : null;
            // Shown at once; the core's state that follows holds the same exchange.
            const stand = this.z.stand && {
                ...this.z.stand,
                verlauf: [...this.z.stand.verlauf, { frage, antwort: a.text }],
            };
            this.setze({ angebot, frage: null, live: null, stand, zeile: a.warnungen[0] ?? null, meldung: a.meldung ?? null });
            await this.lade();
            return true;
        }
        catch (e) {
            this.setze({ frage: null, live: null, zeile: text(e) });
            // Budget or key may be gone now; the state then turns the panel grey.
            await this.lade();
            return false;
        }
    }
    /** A new step: offers and an open applet belonged to the old one. */
    schrittGewechselt() {
        if (this.z.angebot || this.z.applet)
            this.setze({ angebot: null, applet: null });
    }
    /** The number of open hints changed (e.g. by `H`): an offered hint is stale now. */
    hinweiseGeaendert() {
        if (this.z.angebot?.hinweis != null)
            this.hinweisGeoeffnet();
    }
    /** The hint button was clicked and the lesson opened the hint. */
    hinweisGeoeffnet() {
        const a = this.z.angebot;
        if (a)
            this.setze({ angebot: a.applet ? { ...a, hinweis: null } : null });
    }
    oeffneApplet() {
        const applet = this.z.angebot?.applet ?? null;
        if (applet)
            this.setze({ applet });
    }
    schliesseApplet() {
        this.setze({ applet: null });
    }
    setze(teil) {
        this.z = { ...this.z, ...teil };
        for (const l of this.lauscher)
            l();
    }
}
function grau(grund) {
    return { bereit: false, grund, budget: null, verlauf: [], laeuft: false };
}
function text(e) {
    if (typeof e === "string")
        return e;
    if (e instanceof Error)
        return e.message;
    return "Unbekannter Fehler.";
}
