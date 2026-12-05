import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { pdfLesen } from "../api";
import { ladePdf } from "../ansichten/pdf-laden";
import { lektionApi } from "./lektion";
export const KEINE_WAHL = { haken: [], von: "", bis: "", bereiche: [] };
/** Indices of the entries below `i`: those after it until one of its level or above. */
function unter(k, i) {
    const out = [];
    for (let j = i + 1; j < k.length && k[j].ebene > k[i].ebene; j++)
        out.push(j);
    return out;
}
/**
 * The ranges to send: each ticked chapter not inside a ticked one, then the typed pages. Pure,
 * so the window's summary and the test see the same as the core.
 */
export function bereicheAus(k, haken, von, bis, seiten) {
    const drin = new Set([...haken].flatMap((i) => unter(k, i)));
    const out = [...haken]
        .filter((i) => !drin.has(i) && k[i])
        .sort((a, b) => a - b)
        .map((i) => ({ von: k[i].von, bis: k[i].bis }));
    const a = Number(von);
    const b = bis.trim() ? Number(bis) : a;
    if (Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b >= 1 && a <= seiten && b <= seiten) {
        out.push({ von: Math.min(a, b), bis: Math.max(a, b) });
    }
    return out;
}
export const spanne = (s) => (s.von === s.bis ? `${s.von}` : `${s.von}–${s.bis}`);
const oeffnePdf = async (quelle) => ladePdf(await pdfLesen(quelle));
/**
 * QE1: one page of the PDF, small, to see what the ticked pages hold; it starts on the first
 * ticked page, ‹ › flip. Opened once per PDF and closed when the step goes.
 */
export function Vorschau({ quelle, seiten, ab, oeffnen = oeffnePdf, }) {
    const [seite, setSeite] = useState(ab);
    const [fehlt, setFehlt] = useState(false);
    const leinwand = useRef(null);
    const dok = useRef(null);
    useEffect(() => setSeite(ab), [ab]);
    useEffect(() => () => {
        dok.current?.then((d) => d.schliesse(), () => { });
        dok.current = null;
    }, [quelle]);
    useEffect(() => {
        let aus = false;
        dok.current ??= oeffnen(quelle);
        dok.current
            .then((d) => (aus || !leinwand.current ? undefined : d.zeichne(seite, leinwand.current, 220)))
            // No preview is no reason to stop: the pages can still be ticked.
            .catch(() => aus || setFehlt(true));
        return () => {
            aus = true;
        };
    }, [quelle, seite]);
    if (fehlt)
        return null;
    return (_jsxs("figure", { className: "lektion-vorschau", children: [_jsx("canvas", { ref: leinwand, "aria-label": `Vorschau Seite ${seite}` }), _jsxs("figcaption", { children: [_jsx("button", { type: "button", "aria-label": "Seite zur\u00FCck", disabled: seite <= 1, onClick: () => setSeite(seite - 1), children: "\u2039" }), _jsxs("span", { children: ["Seite ", seite, " von ", seiten] }), _jsx("button", { type: "button", "aria-label": "Seite vor", disabled: seite >= seiten, onClick: () => setSeite(seite + 1), children: "\u203A" })] })] }));
}
const HERKUNFT = {
    lesezeichen: "",
    inhaltsverzeichnis: "Kapitel aus dem Inhaltsverzeichnis erkannt. Stimmen die Seiten? Die Vorschau zeigt es.",
    modell: "Kapitel vom Modell aus den ersten Seiten erkannt. Stimmen die Seiten? Die Vorschau zeigt es.",
    keine: "Keine Kapitel gefunden. Wähl die Seiten mit der Vorschau.",
};
/**
 * On „Seiten“ under each chosen PDF (#1337, QE1): its chapters to tick, or pages from … to …. Nothing
 * ticked means the whole file, as before. The core sends only these pages to the tutor.
 */
export function Kapitelwahl({ datei, wahl = KEINE_WAHL, onWahl, laden = lektionApi.gliederung, erkennen = lektionApi.gliederungErkennen, oeffnen, }) {
    const [g, setG] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    const [fehler, setFehler] = useState("");
    const haken = new Set(wahl.haken);
    const { von, bis } = wahl;
    useEffect(() => {
        let aus = false;
        laden(datei).then((x) => aus || setG(x), () => { });
        return () => {
            aus = true;
        };
    }, [datei]);
    const k = g?.kapitel ?? [];
    const melde = (h, v, b) => g && onWahl({ haken: [...h], von: v, bis: b, bereiche: bereicheAus(k, h, v, b, g.seiten) });
    if (!g || g.seiten === 0)
        return null;
    const drin = new Set([...haken].flatMap((i) => unter(k, i)));
    const id = `kapitel-${datei}`;
    return (_jsxs("div", { className: "lektion-kapitelwahl", children: [_jsx("p", { className: "lektion-titel", id: id, children: k.length ? "Nur diese Kapitel (leer = ganzes Skript)" : "Nur diese Seiten (leer = alle)" }), HERKUNFT[g.herkunft] && _jsx("p", { className: "gedaempft", children: HERKUNFT[g.herkunft] }), g.herkunft === "keine" && (_jsxs("p", { children: [_jsx("button", { type: "button", disabled: laeuft, onClick: () => {
                            setLaeuft(true);
                            setFehler("");
                            erkennen(datei).then((x) => setG(x), (e) => setFehler(String(e))).finally(() => setLaeuft(false));
                        }, children: laeuft ? "Das Modell liest die ersten Seiten …" : "Gliederung vom Modell erkennen lassen" }), " ", _jsx("small", { className: "gedaempft", children: "Ein kleiner KI-Aufruf auf die ersten 15 Seiten." })] })), fehler && _jsx("p", { role: "alert", children: fehler }), k.length > 0 && (_jsx("ul", { className: "lektion-kapitel", "aria-labelledby": id, children: k.map((x, i) => (_jsx("li", { style: { paddingLeft: `${(x.ebene - 1) * 1.25}rem` }, children: _jsxs("label", { className: haken.has(i) || drin.has(i) ? "lektion-quelle gewaehlt" : "lektion-quelle", children: [_jsx("input", { type: "checkbox", checked: haken.has(i) || drin.has(i), disabled: drin.has(i), onChange: (e) => {
                                    const h = new Set(haken);
                                    if (e.target.checked)
                                        h.add(i);
                                    else
                                        h.delete(i);
                                    melde(h, von, bis);
                                } }), _jsx("span", { children: x.titel }), _jsxs("small", { children: ["S. ", spanne(x)] })] }) }, i))) })), _jsxs("div", { className: "lektion-seiten", children: [_jsx("span", { children: k.length ? "oder Seiten" : "Seiten" }), _jsx("input", { type: "number", min: 1, max: g.seiten, "aria-label": "Seite von", placeholder: "von", value: von, onChange: (e) => melde(haken, e.target.value, bis) }), _jsx("span", { children: "bis" }), _jsx("input", { type: "number", min: 1, max: g.seiten, "aria-label": "Seite bis", placeholder: "bis", value: bis, onChange: (e) => melde(haken, von, e.target.value) }), _jsxs("small", { children: ["von ", g.seiten] })] }), _jsx(Vorschau, { quelle: g.quelle, seiten: g.seiten, ab: wahl.bereiche[0]?.von ?? 1, oeffnen: oeffnen })] }));
}
