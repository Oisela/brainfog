import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { gehirnChronik } from "../api";
import { chronikSatz, nachTagen, tagTitel, uhrzeit } from "./chronik-text";
function Zeile({ e, onZiel }) {
    const satz = chronikSatz(e);
    const inhalt = (_jsxs(_Fragment, { children: [_jsx("span", { className: "chronik-zeit klein gedaempft", children: uhrzeit(e.t) }), _jsx("span", { className: "chronik-satz", children: satz }), e.titel && _jsx("span", { className: "chronik-titel klein gedaempft", children: e.titel })] }));
    return (_jsx("li", { children: e.ziel.art === "keins" ? (_jsx("div", { className: "chronik-zeile", children: inhalt })) : (_jsx("button", { type: "button", className: "chronik-zeile", onClick: () => onZiel(e.ziel), children: inhalt })) }));
}
/**
 * "Was ist passiert": what was done, renewed or added lately. Read anew each time it opens, and
 * everything on it comes from what the vault holds anyway.
 */
export function Chronik({ onZiel, jetzt = new Date() }) {
    const [liste, setListe] = useState(null);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        let aktuell = true;
        gehirnChronik().then((l) => aktuell && setListe(l), (e) => aktuell && setFehler(String(e)));
        return () => {
            aktuell = false;
        };
    }, []);
    const tage = useMemo(() => nachTagen(liste ?? []), [liste]);
    return (_jsxs("div", { className: "gehirn-flaeche chronik", "data-testid": "gehirn-chronik", children: [_jsx("h2", { children: "Was ist passiert" }), fehler && _jsx("p", { className: "fehler", children: fehler }), !liste && !fehler && _jsx("p", { className: "gedaempft", children: "Wird gelesen \u2026" }), liste?.length === 0 && _jsx("p", { className: "gedaempft", children: "Noch ist nichts passiert. Sobald du lernst, steht es hier." }), tage.map((t) => (_jsxs("section", { "aria-label": tagTitel(t.tag, jetzt), children: [_jsx("h3", { className: "klein gedaempft", children: tagTitel(t.tag, jetzt) }), _jsx("ul", { className: "chronik-liste", children: t.eintraege.map((e, i) => (_jsx(Zeile, { e: e, onZiel: onZiel }, `${e.t}-${e.art}-${i}`))) })] }, t.tag)))] }));
}
