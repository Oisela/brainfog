import { Bruecke } from "./bruecke";
import { PROTOKOLL } from "./protokoll";
/**
 * Stand-in for the applet side of the protocol, written from the spec, not from the kit:
 * the host classes are tested against it without any iframe. The "window" is a `Ziel`
 * that routes `postMessage` to the fake applet, whose answers go back through `annehmen`.
 */
export function baueMock(meta, optionen = {}) {
    const parameter = {};
    for (const [n, p] of Object.entries(meta.parameter))
        parameter[n] = p.standard;
    let nr;
    const empfangen = [];
    const antworten = [];
    const ziel = {
        postMessage(nachricht) {
            const n = nachricht;
            empfangen.push(n);
            if (optionen.stumm || n.protokoll !== PROTOKOLL)
                return;
            queueMicrotask(() => verarbeite(n));
        },
    };
    const bruecke = new Bruecke(ziel);
    function sende(daten) {
        antworten.push(daten);
        bruecke.annehmen(ziel, { protokoll: PROTOKOLL, ...daten });
    }
    function sendeWerte() {
        for (const name of Object.keys(meta.messgroessen)) {
            const wert = optionen.messwert ? optionen.messwert(name, parameter) : Object.values(parameter)[0];
            sende(nr === undefined ? { typ: "wert", name, wert } : { typ: "wert", name, wert, nr });
        }
    }
    function verarbeite(n) {
        if (n.typ === "init") {
            sende({
                typ: "bereit",
                key: meta.key,
                version: meta.version,
                parameter: Object.keys(meta.parameter),
                presets: Object.keys(meta.presets),
                messgroessen: Object.keys(meta.messgroessen),
                ...optionen.bereit,
            });
            sendeWerte();
        }
        else if (n.typ === "preset" || n.typ === "szene") {
            const name = (n.typ === "preset" ? n.name : n.preset);
            if (name !== undefined && optionen.ignoriertePresets?.includes(name))
                return;
            if (name !== undefined)
                Object.assign(parameter, meta.presets[name]?.parameter);
            nr = n.nr;
            sendeWerte();
        }
    }
    return { bruecke, ziel, empfangen, antworten, sende, parameter };
}
