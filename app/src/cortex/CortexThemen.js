import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { hilfsmittelSetzen } from "../api";
import { Schalter } from "../design/Schalter";
import { cortexThemen, wichtigkeitSetzen } from "./befehle";
import { bereitAnteil, bereitText, formelblattErlaubt, naechsteStufe, rateText, stufeName, STUFEN, tageText, } from "./darstellung";
import "./cortex.css";
/** The ring "bereit": the share of important topics that sit, as a circle. */
function Ring({ anteil }) {
    const umfang = 2 * Math.PI * 16;
    return (_jsxs("svg", { className: "cortex-ring", viewBox: "0 0 40 40", strokeWidth: 4, fontSize: 11, "aria-hidden": "true", children: [_jsx("circle", { cx: "20", cy: "20", r: "16", className: "cortex-ring-bahn" }), _jsx("circle", { cx: "20", cy: "20", r: "16", className: "cortex-ring-wert", strokeDasharray: `${anteil * umfang} ${umfang}`, transform: "rotate(-90 20 20)" }), _jsx("text", { x: "20", y: "20", className: "cortex-ring-zahl", children: Math.round(anteil * 100) })] }));
}
/** The chain Σ ➤ ⟳ of a topic on "muss", filled means done; the others say what they get. */
function Kette({ t }) {
    if (t.wichtigkeit !== "muss")
        return _jsx("span", { className: "gedaempft", children: STUFEN.find((s) => s.wert === t.wichtigkeit).was });
    // shortcut: formula and variant are not counted by the core yet, greyed until 0.8.5 K4 delivers them.
    const offen = "zählt der Kern noch nicht";
    return (_jsxs("span", { className: "cortex-kette", children: [_jsx("span", { className: "formel offen", title: `Formel: ${offen}`, "aria-label": `Formel: ${offen}`, children: "\u03A3" }), _jsx("span", { className: t.anfang ? "ansatz geschafft" : "ansatz", title: "Ansatz", "aria-label": `Ansatz ${t.anfang ? "allein gefunden" : "noch nicht allein gefunden"}`, children: "\u27A4" }), _jsx("span", { className: "variante offen", title: `Variante: ${offen}`, "aria-label": `Variante: ${offen}`, children: "\u27F3" })] }));
}
/**
 * The list "Cortex: Themen" of one subject: ring "bereit", formula sheet, and per topic its
 * importance (a click changes it), the state of the chain and how often it came up in past exams.
 */
export function CortexThemen({ fach, onGeaendert, zeigeThemen = true, onThema, version = 0, }) {
    const [daten, setDaten] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [laeuft, setLaeuft] = useState(null);
    const lade = useCallback(() => cortexThemen(fach.id).then((d) => {
        setDaten(d);
        setFehler(null);
    }, (e) => setFehler(String(e))), [fach.id]);
    useEffect(() => {
        void lade();
    }, [lade, version]);
    async function klick(t) {
        setLaeuft(t.thema);
        try {
            await wichtigkeitSetzen(t.thema, naechsteStufe(t.wichtigkeit));
            await lade();
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setLaeuft(null);
        }
    }
    const blatt = formelblattErlaubt(fach.angaben?.hilfsmittel);
    // A given sheet switched off comes back as given, not as one's own.
    // shortcut: remembered while the list is open, upgrade if the core keeps the sheet beside the aid mode.
    const [vorher, setVorher] = useState("eigene");
    async function setzeBlatt(an) {
        const h = fach.angaben?.hilfsmittel;
        if (!an && h?.modus === "gestellt")
            setVorher("gestellt");
        try {
            // Switching off says no aids, the words stay.
            await hilfsmittelSetzen(fach.id, an ? vorher : "keine", h?.text ?? null);
            onGeaendert();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    if (!daten) {
        return fehler ? (_jsxs("p", { className: "klein fehler", role: "alert", children: ["Die Stufen der Themen lie\u00DFen sich nicht lesen: ", fehler] })) : (_jsx("p", { className: "klein gedaempft", children: "Stufen werden gelesen \u2026" }));
    }
    const b = daten.bereit;
    const tage = tageText(b.tage_bis);
    return (_jsxs("section", { className: "cortex-themen", "aria-label": "Cortex: Themen", children: [_jsxs("div", { className: "cortex-kopf", children: [_jsx(Ring, { anteil: bereitAnteil(b) }), _jsxs("div", { className: "cortex-kopf-text", children: [_jsx("span", { "data-testid": "cortex-bereit", children: bereitText(b) }), tage && _jsx("span", { className: "gedaempft", children: tage })] }), zeigeThemen && (_jsx(Schalter, { an: blatt, onWechsel: (an) => void setzeBlatt(an), children: "Formelblatt erlaubt" }))] }), zeigeThemen && _jsx("ul", { className: "cortex-legende klein", "aria-label": "Stufen und Ziel-Behaltensrate", children: STUFEN.map((s) => (_jsxs("li", { className: `cortex-stufe s-${s.wert}`, children: [s.name, " ", _jsx("b", { children: rateText(daten.raten[s.wert]) })] }, s.wert))) }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), zeigeThemen && (daten.themen.length === 0 ? (_jsx("p", { className: "gedaempft", children: "Dieses Fach hat noch keine Themen." })) : (_jsxs("table", { className: "cortex-tabelle", children: [_jsx("thead", { children: _jsxs("tr", { className: "klein gedaempft", children: [_jsx("th", { children: "Thema" }), _jsx("th", { children: "Stufe (Klick \u00E4ndert)" }), _jsx("th", { children: "Kette" }), _jsx("th", { children: "In Altpr\u00FCfungen" })] }) }), _jsx("tbody", { children: daten.themen.map((t) => (_jsxs("tr", { "data-thema": t.thema, children: [_jsx("td", { children: onThema ? (_jsx("button", { className: "verweis", onClick: () => onThema(t.thema, t.titel), children: t.titel })) : t.titel }), _jsxs("td", { children: [_jsx("button", { className: `cortex-stufe s-${t.wichtigkeit}`, disabled: laeuft !== null, "aria-label": `Stufe von ${t.titel}: ${stufeName(t.wichtigkeit)}. Klick ändert auf ${stufeName(naechsteStufe(t.wichtigkeit))}.`, onClick: () => void klick(t), children: stufeName(t.wichtigkeit) }), t.gewaehlt === null && _jsx("span", { className: "klein gedaempft", children: " Vorschlag" }), t.gewaehlt === "tutor" && _jsx("span", { className: "klein gedaempft", children: " vom Tutor" })] }), _jsx("td", { children: _jsx(Kette, { t: t }) }), _jsx("td", { className: "zahl", children: t.pruefungen > 0 ? `${t.pruefungen}×` : "–" })] }, t.thema))) })] })))] }));
}
