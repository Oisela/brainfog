import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { notizSeiteAnlegen } from "../api";
import { notizBestand, useNotizBestand } from "../notizen/bestand";
import { neuerWechsler, Schnellwechsler } from "../notizen/Schnellwechsler";
import { merke, ordnerVon, zuletzt, zuletztZeilen } from "./zuletzt";
import { SchreibSeite } from "./SchreibSeite";
import "../notizen/notizen.css";
import "./schreiben.css";
/** "Datei öffnen" has its own switch: a text picked here opens here, not in "Notizen". */
const oeffnenWechsler = neuerWechsler();
// The open text survives a trip to another place; the view itself is rebuilt each time.
let offenId = null;
/**
 * "Schreiben" (0.8.30, feature 1): a place of its own. It opens the same .md notes as the rest
 * of the app, as a page like A4 with the coach line below. Without an open text: the start page.
 */
export function Schreiben() {
    const [offen, setOffenState] = useState(offenId);
    const [fehler, setFehler] = useState(null);
    function setOffen(id) {
        offenId = id;
        setOffenState(id);
        if (id)
            merke(id);
    }
    useEffect(() => {
        void notizBestand.laden();
    }, [offen]);
    async function neuerText() {
        setFehler(null);
        try {
            // "Ohne Titel" and empty: the page asks for the title first (Seite, `frisch`).
            setOffen((await notizSeiteAnlegen("Ohne Titel", null, [], [])).id);
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    return (_jsxs("div", { className: "schreiben", "data-testid": "schreiben", children: [offen ? (_jsx(SchreibSeite, { id: offen, onZurueck: () => setOffen(null), onOeffne: setOffen }, offen)) : (_jsx(Start, { onNeu: () => void neuerText(), onOeffnen: oeffnenWechsler.oeffne, onWaehle: setOffen, fehler: fehler })), _jsx(Schnellwechsler, { wechsler: oeffnenWechsler, onOeffne: (id) => setOffen(id) })] }));
}
function Start({ onNeu, onOeffnen, onWaehle, fehler }) {
    const { liste } = useNotizBestand();
    const zeilen = useMemo(() => zuletztZeilen(zuletzt(), liste?.notizen ?? []), [liste]);
    return (_jsxs("section", { className: "schreiben-start", "data-testid": "schreiben-start", children: [_jsx("h1", { children: "Schreiben" }), _jsxs("div", { className: "schreiben-knoepfe", children: [_jsx("button", { type: "button", className: "primaer", onClick: onNeu, children: "Neuer Text" }), _jsx("button", { type: "button", onClick: onOeffnen, children: "Datei \u00F6ffnen" })] }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), _jsx("h2", { children: "Zuletzt" }), liste && zeilen.length === 0 && (_jsx("p", { className: "klein gedaempft", children: "Noch nichts. Ein neuer Text oder eine Datei steht danach hier." })), _jsx("ul", { className: "schreiben-zuletzt", "aria-label": "Zuletzt ge\u00F6ffnet", children: zeilen.map((n) => (_jsx("li", { children: _jsxs("button", { type: "button", className: "schreiben-reihe", "data-testid": "schreiben-zuletzt", onClick: () => onWaehle(n.id), children: [_jsx("b", { children: n.titel || "Ohne Titel" }), _jsx("span", { className: "klein gedaempft", children: geaendertWort(n.geaendert) }), _jsx("span", { className: "klein gedaempft", children: ordnerVon(n.pfad) || "Notizen" })] }) }, n.id))) })] }));
}
/** "heute", "gestern" or the date, as in the design. */
export function geaendertWort(iso, jetzt = new Date()) {
    if (!iso)
        return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime()))
        return "";
    const tag = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const tage = Math.round((tag(jetzt) - tag(d)) / 86_400_000);
    if (tage === 0)
        return "heute";
    if (tage === 1)
        return "gestern";
    return `${d.getDate()}. ${d.getMonth() + 1}.`;
}
