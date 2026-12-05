import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { AUSGABE_KEY, geraeteAnwenden, geraeteListe, geraeteTestton, gemerktesGeraet, merkeGeraet, MIKROFON_KEY, pegelLesen, pegelStart, pegelStopp, } from "../sprache/api";
import { GespeichertMarke, useGespeichert } from "./gespeichert";
import { fehlerText } from "./meldungen";
const PEGEL_MS = 100;
export const TAURI_GERAETE = {
    liste: geraeteListe,
    anwenden: geraeteAnwenden,
    testton: geraeteTestton,
    pegelStart,
    pegel: pegelLesen,
    pegelStopp,
};
function Wahl({ id, titel, namen, standard, gewaehlt, onWahl, }) {
    const fehlt = gewaehlt !== null && !namen.includes(gewaehlt);
    return (_jsxs("select", { id: id, "aria-label": titel, value: gewaehlt ?? "", onChange: (e) => onWahl(e.target.value || null), "data-testid": id, children: [_jsx("option", { value: "", children: standard ? `Systemstandard (${standard})` : "Systemstandard" }), fehlt && _jsxs("option", { value: gewaehlt, children: [gewaehlt, " (nicht angeschlossen)"] }), namen.map((n) => (_jsx("option", { value: n, children: n }, n)))] }));
}
/** Microphone and output for dictation, live mode and reading aloud; the choice stays on this device. */
export function GeraeteWahl({ api = TAURI_GERAETE }) {
    const { melde } = useGespeichert();
    const [liste, setListe] = useState(null);
    const [mikrofon, setMikrofon] = useState(() => gemerktesGeraet(MIKROFON_KEY));
    const [ausgabe, setAusgabe] = useState(() => gemerktesGeraet(AUSGABE_KEY));
    const [pegel, setPegel] = useState(0);
    const [fehler, setFehler] = useState(null);
    const [pegelFehler, setPegelFehler] = useState(null);
    const [toent, setToent] = useState(false);
    useEffect(() => {
        let lebt = true;
        api.liste().then((l) => lebt && setListe(l), (e) => lebt && setFehler(fehlerText(e)));
        return () => {
            lebt = false;
        };
    }, [api]);
    // The meter listens on the chosen microphone while this page is open and again after each change.
    useEffect(() => {
        let lebt = true;
        let uhr;
        api
            .anwenden()
            .then(() => api.pegelStart())
            .then(() => {
            if (!lebt)
                return;
            setPegelFehler(null);
            uhr = setInterval(() => {
                api.pegel().then((p) => lebt && setPegel(p), () => { });
            }, PEGEL_MS);
        }, (e) => lebt && setPegelFehler(fehlerText(e)));
        return () => {
            lebt = false;
            if (uhr)
                clearInterval(uhr);
            setPegel(0);
            void api.pegelStopp().catch(() => { });
        };
    }, [api, mikrofon]);
    function waehleMikrofon(name) {
        setMikrofon(name);
        merkeGeraet(MIKROFON_KEY, name);
        melde("geraet-mikrofon");
    }
    async function waehleAusgabe(name) {
        setAusgabe(name);
        merkeGeraet(AUSGABE_KEY, name);
        try {
            await api.anwenden();
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
        melde("geraet-ausgabe");
    }
    async function testton() {
        setFehler(null);
        setToent(true);
        try {
            await api.anwenden();
            await api.testton();
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
        finally {
            setToent(false);
        }
    }
    const mikrofonFehlt = mikrofon !== null && liste !== null && !liste.eingaenge.includes(mikrofon);
    const ausgabeFehlt = ausgabe !== null && liste !== null && !liste.ausgaenge.includes(ausgabe);
    return (_jsxs("section", { id: "e-sprache-geraete", "aria-labelledby": "h-sprache-geraete", children: [_jsx("h2", { id: "h-sprache-geraete", children: "Mikrofon und Ausgabe" }), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("label", { className: "einstellung-name", htmlFor: "geraet-mikrofon", children: "Mikrofon" }), _jsx("span", { className: "einstellung-beschreibung", children: "Gilt f\u00FCr Diktat und Live-Modus. Wird nur auf diesem Ger\u00E4t gespeichert." })] }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: "geraet-mikrofon" }), _jsx(Wahl, { id: "geraet-mikrofon", titel: "Mikrofon", namen: liste?.eingaenge ?? [], standard: liste?.standard_eingang ?? null, gewaehlt: mikrofon, onWahl: waehleMikrofon })] })] }), _jsxs("div", { className: "geraet-pegel", children: [_jsx("span", { className: "pegel", role: "meter", "aria-label": "Mikrofonpegel", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(pegel * 100), "data-testid": "geraet-pegel", children: _jsx("span", { className: "pegel-fuellung", style: { width: `${Math.round(pegel * 100)}%` } }) }), _jsx("span", { className: "klein gedaempft", children: "Sprich kurz: Der Balken sollte ausschlagen." })] }), pegelFehler && (_jsx("p", { className: "fehler", role: "alert", "data-testid": "geraet-pegel-fehler", children: pegelFehler })), mikrofonFehlt && (_jsxs("p", { className: "klein gedaempft", role: "status", "data-testid": "geraet-mikrofon-fehlt", children: ["\u201E", mikrofon, "\u201C ist nicht angeschlossen. Die App nimmt den Systemstandard."] })), _jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("label", { className: "einstellung-name", htmlFor: "geraet-ausgabe", children: "Ausgabe" }), _jsx("span", { className: "einstellung-beschreibung", children: "Gilt f\u00FCr Live-Modus und Vorlesen. Mit Kopfh\u00F6rer h\u00F6rt das Mikrofon die Stimme nicht mit." })] }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: "geraet-ausgabe" }), _jsx(Wahl, { id: "geraet-ausgabe", titel: "Ausgabe", namen: liste?.ausgaenge ?? [], standard: liste?.standard_ausgang ?? null, gewaehlt: ausgabe, onWahl: (n) => void waehleAusgabe(n) }), _jsx("button", { type: "button", disabled: toent, onClick: () => void testton(), "data-testid": "geraet-testton", children: "Testton" })] })] }), ausgabeFehlt && (_jsxs("p", { className: "klein gedaempft", role: "status", "data-testid": "geraet-ausgabe-fehlt", children: ["\u201E", ausgabe, "\u201C ist nicht angeschlossen. Die App nimmt den Systemstandard."] })), fehler && (_jsx("p", { className: "fehler", role: "alert", "data-testid": "geraet-fehler", children: fehler }))] }));
}
