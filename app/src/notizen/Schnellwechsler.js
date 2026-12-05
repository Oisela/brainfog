import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { Dialog } from "../design/Dialog";
import { notizSeiteAnlegen } from "../api";
import { normalisiere } from "../lernen/liste";
import { notizBestand, useNotizBestand } from "./bestand";
import { treffer } from "./wechsler";
import "./reiter.css";
/** Whether the quick switcher is open; Strg+O and the search button of the tree open it. */
export function neuerWechsler() {
    let offen = false;
    const hoerer = new Set();
    const setze = (wert) => {
        if (wert === offen)
            return;
        offen = wert;
        for (const f of hoerer)
            f();
    };
    return {
        offen: () => offen,
        abonniere: (f) => {
            hoerer.add(f);
            return () => hoerer.delete(f);
        },
        oeffne: () => setze(true),
        schliesse: () => setze(false),
    };
}
export const notizWechsler = neuerWechsler();
/**
 * The quick switcher of Obsidian: type a few letters of a title, a slip included, and Enter
 * opens the note. Without a match, Enter makes a new note of that name.
 */
export function Schnellwechsler({ onOeffne, wechsler = notizWechsler }) {
    const offen = useSyncExternalStore(wechsler.abonniere, wechsler.offen);
    if (!offen)
        return null;
    return _jsx(Wechsler, { onOeffne: onOeffne, wechsler: wechsler });
}
function Wechsler({ onOeffne, wechsler }) {
    const { liste } = useNotizBestand();
    const [suche, setSuche] = useState("");
    const [wahl, setWahl] = useState(0);
    const [fehler, setFehler] = useState(null);
    const listeId = useId();
    useEffect(() => {
        // Notes may have come in from Obsidian or a sync since the list was read.
        void notizBestand.laden();
    }, []);
    const gefunden = useMemo(() => treffer(liste?.notizen ?? [], suche), [liste, suche]);
    const titel = suche.trim();
    // A new note of this name, unless one is called exactly so.
    const neu = titel !== "" && !gefunden.some((n) => normalisiere(n.titel) === normalisiere(titel));
    const anzahl = gefunden.length + (neu ? 1 : 0);
    const aktuell = Math.min(wahl, Math.max(anzahl - 1, 0));
    function zu() {
        wechsler.schliesse();
    }
    async function nimm(i, neuerTab) {
        const n = gefunden[i];
        if (n) {
            zu();
            onOeffne(n.id, neuerTab);
            return;
        }
        if (!neu)
            return;
        try {
            const seite = await notizSeiteAnlegen(titel, null, [], []);
            zu();
            onOeffne(seite.id, neuerTab);
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    function onTaste(e) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (anzahl === 0)
                return;
            setWahl((aktuell + (e.key === "ArrowDown" ? 1 : anzahl - 1)) % anzahl);
        }
        else if (e.key === "Enter") {
            e.preventDefault();
            void nimm(aktuell, e.ctrlKey || e.metaKey);
        }
    }
    const option = (i) => `${listeId}-${i}`;
    return (_jsxs(Dialog, { schleier: true, schleierKlasse: "wechsler-schleier", className: "wechsler", label: "Notiz \u00F6ffnen", "data-testid": "wechsler", onSchliessen: zu, children: [_jsx("input", { autoFocus: true, className: "wechsler-feld", role: "combobox", "aria-expanded": "true", "aria-controls": listeId, "aria-activedescendant": anzahl > 0 ? option(aktuell) : undefined, "aria-autocomplete": "list", "aria-label": "Titel der Notiz", placeholder: "Notiz suchen \u2026", "data-testid": "wechsler-feld", value: suche, onChange: (e) => {
                    setSuche(e.target.value);
                    setWahl(0);
                    setFehler(null);
                }, onKeyDown: onTaste }), _jsxs("ul", { className: "wechsler-liste", id: listeId, role: "listbox", "aria-label": "Notizen", children: [gefunden.map((n, i) => (_jsxs("li", { id: option(i), role: "option", "aria-selected": i === aktuell, "data-testid": "wechsler-treffer", onMouseMove: () => setWahl(i), onClick: (e) => void nimm(i, e.ctrlKey || e.metaKey), children: [_jsx("span", { className: "wechsler-titel", children: n.titel || "Ohne Titel" }), _jsx("span", { className: "wechsler-pfad klein gedaempft", children: n.pfad.replace(/^notizen\//, "").replace(/[^/]*$/, "") })] }, `${n.id}:${n.pfad}`))), neu && (_jsx("li", { id: option(gefunden.length), role: "option", "aria-selected": aktuell === gefunden.length, "data-testid": "wechsler-neu", onMouseMove: () => setWahl(gefunden.length), onClick: (e) => void nimm(gefunden.length, e.ctrlKey || e.metaKey), children: _jsxs("span", { className: "wechsler-titel", children: ["Neue Notiz \u201E", titel, "\u201C"] }) }))] }), liste && anzahl === 0 && _jsx("p", { className: "klein gedaempft wechsler-leer", children: "Noch keine Notiz." }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), _jsxs("p", { className: "wechsler-fuss klein gedaempft", children: [_jsx("kbd", { children: "\u2191" }), _jsx("kbd", { children: "\u2193" }), " w\u00E4hlen \u00B7 ", _jsx("kbd", { children: "Enter" }), " \u00F6ffnen \u00B7 ", _jsx("kbd", { children: "Strg+Enter" }), " im neuen Tab \u00B7 ", _jsx("kbd", { children: "Esc" }), " schlie\u00DFen"] })] }));
}
