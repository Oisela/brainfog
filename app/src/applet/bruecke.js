import { PROTOKOLL, parseAppletNachricht, } from "./protokoll";
/**
 * Host side of the applet protocol. It knows only the one window it was made for and has no
 * DOM or Tauri dependency, so the counterpart can be faked in tests.
 *
 * The caller feeds incoming `message` events to `annehmen`. That is where the rule "only
 * accept messages from exactly this iframe" lives.
 */
export class Bruecke {
    ziel;
    lauscher = new Set();
    letzteNr = 0;
    constructor(ziel) {
        this.ziel = ziel;
    }
    /**
     * Takes one incoming message. Returns whether it was accepted: it must come from the applet
     * window itself and pass the schema check. Everything else is ignored without a trace.
     */
    annehmen(quelle, daten) {
        if (quelle !== this.ziel)
            return false;
        const nachricht = parseAppletNachricht(daten);
        if (!nachricht)
            return false;
        for (const l of [...this.lauscher])
            l(nachricht);
        return true;
    }
    abonniere(l) {
        this.lauscher.add(l);
        return () => this.lauscher.delete(l);
    }
    /** Next running number. Reserve it first when the answer may arrive before `preset` returns. */
    reserviereNr() {
        return ++this.letzteNr;
    }
    /** Once after the `load` of the iframe. The applet answers with `bereit`. */
    init(init) {
        this.sende({ typ: "init", ...init });
    }
    preset(name, nr = this.reserviereNr()) {
        this.sende({ typ: "preset", name, nr });
        return nr;
    }
    szene(szene, nr = this.reserviereNr()) {
        this.sende({ typ: "szene", nr, ...szene });
        return nr;
    }
    sperre(aktiv) {
        this.sende({ typ: "sperre", aktiv });
    }
    ausblenden(teile) {
        this.sende({ typ: "ausblenden", teile: [...teile] });
    }
    /** Whether the tile can be seen; out of sight the frame holds back `requestAnimationFrame` (AP1). */
    sichtbar(aktiv) {
        this.sende({ typ: "sichtbar", aktiv });
    }
    /** Asks for a picture of the drawing (BUEHNE-8); the applet answers with `bild` and this `nr`. */
    bild(nr) {
        this.sende({ typ: "bild", nr });
    }
    /** A short command to an explanation tile; it answers `getan` or `befehl_fehler` with this `nr`. */
    befehl(befehl, nr = this.reserviereNr()) {
        this.sende({ typ: "befehl", nr, befehl });
        return nr;
    }
    /** Asks an explanation tile to walk its steps, with the Drehbuch's marks (`probe.ts` gathers the answers). */
    probe(nr = this.reserviereNr(), zeichen = []) {
        this.sende({ typ: "probe", nr, ...(zeichen.length ? { zeichen } : {}) });
        return nr;
    }
    sende(nachricht) {
        // The sandboxed applet has the opaque origin "null", which cannot be addressed, so the
        // target is "*". The message carries nothing secret.
        this.ziel.postMessage({ protokoll: PROTOKOLL, ...nachricht }, "*");
    }
}
