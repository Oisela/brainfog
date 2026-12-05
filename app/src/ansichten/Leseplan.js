import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { abschnittAbhaken, abschnittOeffnen } from "../api";
import { Hilfe } from "../design/Hilfe";
import { SymbolBild } from "../design/SymbolBild";
import { Formeltext } from "../markdown/Formeltext";
import { artSymbol, seitenText, standText } from "./leseplan-darstellung";
import "./blatt.css";
import "./leseplan.css";
function AbschnittZeile({ fach, abschnitt: a, naechster, onThema, onGeaendert, onFehler, }) {
    async function setze(gelesen) {
        try {
            await abschnittAbhaken(fach, a.nr, gelesen);
            onFehler(null);
            onGeaendert();
        }
        catch (e) {
            onFehler(String(e));
        }
    }
    async function oeffne() {
        try {
            await abschnittOeffnen(fach, a.nr);
            onFehler(null);
        }
        catch (e) {
            onFehler(String(e));
        }
    }
    return (_jsxs("tr", { "data-testid": "lese-abschnitt", className: naechster ? "lese-naechster" : undefined, children: [_jsx("td", { children: _jsx("input", { type: "checkbox", "aria-label": `${a.titel} gelesen`, checked: a.gelesen, onChange: (e) => void setze(e.target.checked) }) }), _jsx("td", { className: "nr", children: a.nr }), _jsxs("td", { children: [_jsxs("span", { className: "lese-titel", children: [_jsx(SymbolBild, { name: artSymbol(a), groesse: 14 }), a.link ? (_jsx("button", { className: "verweis", title: "\u00D6ffnen", onClick: () => void oeffne(), children: _jsx(Formeltext, { text: a.titel }) })) : (_jsx(Formeltext, { text: a.titel })), a.optional && _jsx("span", { className: "klein gedaempft", children: "optional" })] }), a.themen.length > 0 && (_jsx("span", { className: "lese-themen klein", children: a.themen.map((t) => (_jsx("button", { className: "verweis", onClick: () => onThema(t.id), children: t.titel }, t.id))) }))] }), _jsx("td", { className: "klein gedaempft", children: a.quelle ?? "–" }), _jsx("td", { className: "klein gedaempft", children: a.seiten ? seitenText(a.seiten) : "–" }), _jsx("td", { className: "klein gedaempft lese-zahl", children: a.minuten ?? "–" })] }));
}
/** The plan of a subject as a table: ticks in the first column, the next section marked. */
export function LeseplanListe({ plan, onThema, onGeaendert, }) {
    const [fehler, setFehler] = useState(null);
    return (_jsxs("section", { className: "leseplan", "aria-labelledby": "leseplan-titel", "data-testid": "leseplan", children: [_jsxs("h3", { id: "leseplan-titel", children: [_jsx(Hilfe, { name: plan.titel, text: "Ein Haken merkt sich nur, wo du stehst. Auch was du auf dem E-Reader gelesen hast, hakst du hier ab, und ein Haken l\u00E4sst sich wieder entfernen. Stufen und Wiederholungen \u00E4ndert das nicht.", children: _jsx(Formeltext, { text: plan.titel }) }), _jsxs("span", { className: "klein gedaempft", children: [" ", standText(plan)] })] }), _jsxs("table", { className: "blatt-tabelle", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { scope: "col", "aria-label": "Gelesen" }), _jsx("th", { scope: "col", children: "Nr" }), _jsx("th", { scope: "col", children: "Abschnitt" }), _jsx("th", { scope: "col", children: "Quelle" }), _jsx("th", { scope: "col", children: "Seiten" }), _jsx("th", { scope: "col", children: "Min" })] }) }), _jsx("tbody", { children: plan.abschnitte.map((a) => (_jsx(AbschnittZeile, { fach: plan.fach, abschnitt: a, naechster: a.nr === plan.naechster, onThema: onThema, onGeaendert: onGeaendert, onFehler: setFehler }, a.nr))) })] }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), plan.kaputt.map((k) => (_jsx("p", { className: "klein gedaempft", children: k }, k)))] }));
}
