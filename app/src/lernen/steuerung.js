/** The bet's measurement must arrive within this time (docs/FORMAT.md, "Messung"). */
export const WETTE_FRIST_MS = 5000;
/**
 * Typing is reported at most once per this interval: the 90 s clock only needs to know that
 * someone is typing, not every key. The glow is cleared at once (see `eingabe`).
 */
export const EINGABE_TAKT_MS = 1000;
/** Actions that come from the clock or the applet, not from the learner. */
const NEBENBEI = new Set([
    "uhr",
    "eingabe",
    "denkfeld",
    "hintergrund",
    "messwert",
    "wette_zeitlimit",
    "applet_neu",
]);
/**
 * Drives one lesson through the core. It holds no rules: it forwards actions, keeps the last
 * state, posts the core's applet messages in order and runs the two timers the core asks for
 * (the help clock and the 5 s of a bet). Calls are serialized, so a fast key sequence reaches
 * the core in the order it was typed.
 */
export class Steuerung {
    api;
    jetzt;
    z = { stand: null, zeile: null, sperre: false, ausblenden: [], weissNicht: null };
    lauscher = new Set();
    kette = Promise.resolve();
    uhrTimer;
    wetteTimer;
    /** The bet `nr` the running 5 s timer belongs to; the same `nr` again does not restart it. */
    wetteTimerNr = null;
    ziel = null;
    warteschlange = [];
    letzteEingabe = Number.NEGATIVE_INFINITY;
    /** A choice of the Haenger line is on its way to the core (see `haenger`). */
    haengerUnterwegs = false;
    /** After `beende` no timer is set any more, also not by an answer still on its way. */
    beendet = false;
    constructor(api, jetzt = () => performance.now()) {
        this.api = api;
        this.jetzt = jetzt;
    }
    zustand = () => this.z;
    abonniere = (l) => {
        this.lauscher.add(l);
        return () => this.lauscher.delete(l);
    };
    /** The current step, if a step is open. */
    aktuell() {
        const a = this.z.stand?.ansicht;
        return a?.phase === "schritt" ? (a.schritte[a.schritte.length - 1] ?? null) : null;
    }
    /**
     * Starts a lesson; `false` if the core refused (the reason is in `zeile`). A refused start
     * leaves the running lesson and its applet exactly as they were.
     */
    starte(lektion, stufe, tiefe) {
        return this.reihe(async () => {
            this.beendet = false;
            try {
                const stand = await (tiefe && tiefe !== "voll"
                    ? this.api.start(lektion, stufe, this.jetzt(), tiefe)
                    : this.api.start(lektion, stufe, this.jetzt()));
                this.neuesApplet();
                this.uebernimm(stand, true);
                return true;
            }
            catch (e) {
                this.setze({ zeile: text(e) });
                return false;
            }
        });
    }
    /** Picks up a running lesson after the view was left. */
    fortsetzen() {
        return this.reihe(async () => {
            // StrictMode mounts twice (mount, `beende`, mount): the second mount must run timers again.
            this.beendet = false;
            try {
                const stand = await this.api.stand(this.jetzt());
                if (stand) {
                    this.neuesApplet();
                    this.uebernimm(stand, true);
                    // The applet frame is new and blank: the core sends what restores it.
                    this.uebernimm(await this.api.aktion({ art: "applet_neu" }, this.jetzt()), false);
                }
            }
            catch (e) {
                this.setze({ zeile: text(e) });
            }
            return this.z.stand;
        });
    }
    /** Sends one action. A refusal of the core becomes the one line, the state stays. */
    tu(aktion) {
        return this.reihe(async () => {
            if (!this.z.stand)
                return null;
            try {
                const schritt = this.aktuell()?.id ?? null;
                const stand = await this.api.aktion(aktion, this.jetzt());
                if (aktion.art === "weiss_nicht")
                    this.setze({ weissNicht: schritt });
                else if (aktion.art === "versuch" || aktion.art === "auswahl")
                    this.setze({ weissNicht: null });
                this.uebernimm(stand, !NEBENBEI.has(aktion.art));
            }
            catch (e) {
                if (!NEBENBEI.has(aktion.art))
                    this.setze({ zeile: text(e) });
            }
            return this.z.stand;
        });
    }
    /** Returns whether the key was used (then the caller prevents its default). */
    taste(t) {
        const stand = this.z.stand;
        if (!stand)
            return false;
        const phase = stand.ansicht.phase;
        switch (t.art) {
            case "weiter":
                if (phase !== "einleitung" && phase !== "schritt")
                    return false;
                void this.tu({ art: "weiter" });
                return true;
            case "ueberspringen":
                void this.tu({ art: "ueberspringen" });
                return true;
            case "hinweis":
                if (phase !== "schritt")
                    return false;
                void this.tu({ art: "hinweis" });
                return true;
            case "weiss_nicht":
                if (phase !== "schritt")
                    return false;
                void this.tu({ art: "weiss_nicht" });
                return true;
            case "papier":
                void this.tu({ art: "papier", an: !stand.papier });
                return true;
            case "abschicken":
                return false;
            case "haenger":
                return this.haenger({ art: "haenger_wahl", wahl: t.wahl });
            case "haenger_weg":
                return this.haenger({ art: "haenger_weg" });
            case "woran_weg":
                if (!this.aktuell()?.woran_frage)
                    return false;
                void this.tu({ art: "fehlertyp_weg" });
                return true;
            case "pause_ende":
                if (!stand.pause)
                    return false;
                void this.tu({ art: "pause_ende" });
                return true;
            case "option": {
                // Digits place an open bet; for a choice question the field toggles options itself.
                const wette = this.aktuell()?.wette;
                if (wette?.stand.stand !== "offen" || wette.optionen.length === 0)
                    return false;
                if (t.nr >= wette.optionen.length)
                    return true;
                void this.tu({ art: "wetten", wahl: t.nr });
                return true;
            }
        }
    }
    /**
     * A choice in the Haenger line or dismissing it, by key or click. Only while the core shows
     * the line, and one at a time: the core logs every choice, so a second press before its
     * answer arrives (the line still visible here) must not log a second one.
     */
    haenger(aktion) {
        if (this.z.stand?.hilfe !== "haenger_zeile")
            return false;
        if (this.haengerUnterwegs)
            return true;
        this.haengerUnterwegs = true;
        void this.tu(aktion).finally(() => {
            this.haengerUnterwegs = false;
        });
        return true;
    }
    /** Typing in the thinking field. Throttled, except while `H` glows (it must fade at once). */
    eingabe() {
        const t = this.jetzt();
        if (t - this.letzteEingabe < EINGABE_TAKT_MS && this.z.stand?.hilfe !== "h_leuchten")
            return;
        this.letzteEingabe = t;
        void this.tu({ art: "eingabe" });
    }
    /** The applet reported `bereit`: queued scene and preset messages go out now. */
    appletBereit(ziel) {
        this.ziel = ziel;
        const offen = this.warteschlange;
        this.warteschlange = [];
        for (const n of offen)
            this.sende(n);
    }
    /** A `wert` of the applet. Only while a bet measures is it worth a call; the core decides. */
    messwert(name, wert, nr) {
        if (this.aktuell()?.wette?.stand.stand !== "misst")
            return;
        void this.tu({ art: "messwert", name, wert, ...(nr === undefined ? {} : { nr }) });
    }
    appletFehlt() {
        this.ziel = null;
        this.warteschlange = [];
        void this.tu({ art: "applet_fehlt" });
    }
    /** Stops the timers, e.g. when the view unmounts. The session itself goes on in the core. */
    beende() {
        this.beendet = true;
        clearTimeout(this.uhrTimer);
        clearTimeout(this.wetteTimer);
        this.uhrTimer = undefined;
        this.wetteTimer = undefined;
        this.wetteTimerNr = null;
    }
    // --- internals -----------------------------------------------------------------------------
    reihe(f) {
        const weiter = this.kette.then(f, f);
        this.kette = weiter.catch(() => undefined);
        return weiter;
    }
    setze(teil) {
        this.z = { ...this.z, ...teil };
        for (const l of [...this.lauscher])
            l();
    }
    /** A new applet frame starts unlocked and shows everything until the core says otherwise. */
    neuesApplet() {
        this.ziel = null;
        this.warteschlange = [];
        this.z = { ...this.z, sperre: false, ausblenden: [] };
        clearTimeout(this.wetteTimer);
        this.wetteTimer = undefined;
        this.wetteTimerNr = null;
    }
    uebernimm(stand, zeileWeg) {
        let { sperre, ausblenden } = this.z;
        for (const n of stand.nachrichten) {
            if (n.typ === "sperre")
                sperre = n.aktiv;
            else if (n.typ === "ausblenden")
                ausblenden = n.teile;
            this.sende(n);
        }
        this.setze({
            stand,
            sperre,
            ausblenden,
            ...(zeileWeg ? { zeile: null } : {}),
        });
        clearTimeout(this.uhrTimer);
        this.uhrTimer = undefined;
        if (this.beendet)
            return;
        if (stand.naechste_uhr_ms !== null) {
            this.uhrTimer = setTimeout(() => void this.tu({ art: "uhr" }), stand.naechste_uhr_ms);
        }
        // The core reports the `nr` as long as the bet measures: one timer per `nr`, also after
        // coming back to the view (then the 5 s start again, the bet must not hang).
        if (stand.wette_nr === null) {
            clearTimeout(this.wetteTimer);
            this.wetteTimer = undefined;
            this.wetteTimerNr = null;
        }
        else if (stand.wette_nr !== this.wetteTimerNr) {
            const nr = stand.wette_nr;
            clearTimeout(this.wetteTimer);
            this.wetteTimerNr = nr;
            this.wetteTimer = setTimeout(() => {
                this.wetteTimerNr = null;
                void this.tu({ art: "wette_zeitlimit", nr });
            }, WETTE_FRIST_MS);
        }
    }
    /**
     * Lock and hidden parts also live in the state, which the frame applies once the applet is
     * ready; scenes and presets carry a number and must arrive in order, so they wait.
     */
    sende(n) {
        const ziel = this.ziel;
        if (!ziel) {
            if (n.typ === "szene" || n.typ === "preset")
                this.warteschlange.push(n);
            return;
        }
        switch (n.typ) {
            case "szene": {
                const szene = { fest: n.fest };
                if (n.preset !== undefined)
                    szene.preset = n.preset;
                if (n.parameter !== undefined)
                    szene.parameter = n.parameter;
                ziel.szene(szene, n.nr);
                break;
            }
            case "preset":
                ziel.preset(n.name, n.nr);
                break;
            case "sperre":
                ziel.sperre(n.aktiv);
                break;
            case "ausblenden":
                ziel.ausblenden(n.teile);
                break;
        }
    }
}
function text(e) {
    if (typeof e === "string")
        return e;
    if (e instanceof Error)
        return e.message;
    return "Unbekannter Fehler.";
}
