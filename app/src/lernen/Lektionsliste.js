import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useMemo, useRef, useState } from "react";
import { Bearbeitfeld } from "../ansichten/Bearbeiten";
import { anzahl, erledigt, filtere, gliedere, istAufgabe, nachThema, rollenWort, sagtNichtsNeues } from "./liste";
import { laufText } from "./spieler-darstellung";
import { lies, schreib } from "../einstellungen/speicher";
import "../steuerung/steuerung.css";
/** So many tasks stand above the list; the rest comes in its turn. */
const MAX_ZUERST = 3;
const ARTEN = [
    ["alle", "Alle"],
    ["pfade", "Lernpfade"],
    ["aufgaben", "Aufgaben"],
    ["altaufgaben", "Altaufgaben"],
];
/** The filter stays as he left it. */
export const FILTER_KEY = "lernen.liste.filter";
function gespeichert() {
    try {
        const f = JSON.parse(lies(FILTER_KEY) ?? "{}");
        const art = ARTEN.some(([a]) => a === f.art) ? f.art : "alle";
        return { art, nurOffen: f.nurOffen === true };
    }
    catch {
        return { art: "alle", nurOffen: false };
    }
}
/** "Lernen" without a lesson open: where to continue, then every lesson by chapter. */
export function Lektionsliste({ liste, faecher, laufend, onWaehle, onWeiter, onUmbenennen, zuerst = [] }) {
    const [suche, setSuche] = useState("");
    const [start] = useState(gespeichert);
    const [art, setArtRoh] = useState(start.art);
    const [nurOffen, setNurOffenRoh] = useState(start.nurOffen);
    const setArt = (a) => {
        setArtRoh(a);
        schreib(FILTER_KEY, JSON.stringify({ art: a, nurOffen }));
    };
    const setNurOffen = (n) => {
        setNurOffenRoh(n);
        schreib(FILTER_KEY, JSON.stringify({ art, nurOffen: n }));
    };
    const sucheRef = useRef(null);
    const gruppen = useMemo(() => gliedere(liste ?? [], faecher ?? []), [liste, faecher]);
    const gezeigt = useMemo(() => filtere(gruppen, { suche, art, nurOffen }), [gruppen, suche, art, nurOffen]);
    const mitAufgaben = useMemo(() => (liste ?? []).some(istAufgabe), [liste]);
    const zahl = anzahl(gezeigt);
    const eintraege = useMemo(() => gruppen.flatMap((f) => f.kapitel.flatMap((k) => k.eintraege)), [gruppen]);
    const vorn = zuerst
        .flatMap((u) => eintraege.filter((e) => e.lektion.id === u.lektion).map((e) => ({ u, e })))
        .slice(0, MAX_ZUERST);
    const gefiltert = suche.trim() !== "" || art !== "alle" || nurOffen;
    function onSucheTaste(e) {
        if (e.key === "Escape" && suche) {
            e.preventDefault();
            e.stopPropagation();
            setSuche("");
        }
        // Exactly one match: Enter opens it, so search and start need no mouse.
        if (e.key === "Enter" && zahl === 1) {
            const e1 = gezeigt[0].kapitel[0].eintraege[0];
            onWaehle(e1.lektion, e1);
        }
    }
    function leeren() {
        setSuche("");
        setArt("alle");
        setNurOffenRoh(false);
        schreib(FILTER_KEY, JSON.stringify({ art: "alle", nurOffen: false }));
        sucheRef.current?.focus();
    }
    if (liste === null)
        return _jsx("p", { className: "gedaempft", children: "Lektionen werden gelesen \u2026" });
    if (liste.length === 0) {
        return (_jsxs("p", { className: "gedaempft", children: ["In diesem Vault gibt es noch keine Lektion. Lektionen liegen als Markdown unter", " ", _jsx("span", { className: "mono", children: "faecher/<fach>/lektionen/" }), "."] }));
    }
    return (_jsxs(_Fragment, { children: [laufend && (_jsxs("div", { className: "weiterlernen", children: [_jsxs("div", { className: "weiterlernen-text", children: [_jsx("span", { className: "status status-laeuft", children: "L\u00E4uft gerade" }), _jsx("span", { className: "weiterlernen-titel", children: laufend.titel }), _jsx("span", { className: "klein gedaempft", children: laufText(laufend) })] }), _jsx("button", { className: "primaer", onClick: onWeiter, children: "Weiterlernen" })] })), vorn.length > 0 && !suche.trim() && art !== "pfade" && (_jsxs("section", { className: "zuerst-dran", "aria-label": "Zuerst dran", "data-testid": "zuerst-dran", children: [_jsx("h2", { children: "Zuerst dran" }), _jsx("ul", { children: vorn.map(({ u, e }) => (_jsxs("li", { children: [_jsx("button", { className: "verweis", onClick: () => onWaehle(e.lektion, e), children: u.titel }), u.warum && _jsx("span", { className: "klein gedaempft", children: u.warum })] }, u.lektion))) })] })), _jsxs("div", { className: "lernen-werkzeug", role: "search", children: [_jsx("input", { ref: sucheRef, type: "search", className: "lernen-suche", "data-testid": "lektion-suche", "aria-label": "Lektion suchen", placeholder: "Suchen nach Titel, Thema oder Nummer", value: suche, onChange: (e) => setSuche(e.target.value), onKeyDown: onSucheTaste }), mitAufgaben && (_jsx("span", { className: "auswahl", role: "group", "aria-label": "Art", children: ARTEN.map(([a, wort]) => (_jsx("button", { "aria-pressed": a === art, onClick: () => setArt(a), children: wort }, a))) })), _jsx("button", { "aria-pressed": nurOffen, onClick: () => setNurOffen(!nurOffen), children: "Nur offen" }), _jsx("span", { className: "klein gedaempft lernen-zahl", "aria-live": "polite", children: gefiltert ? `${zahl} von ${liste.length}` : liste.length === 1 ? "1 Lektion" : `${liste.length} Lektionen` })] }), gezeigt.length === 0 ? (_jsxs("div", { className: "lernen-leer", children: [_jsx("p", { className: "gedaempft", children: suche.trim()
                            ? `Keine Lektion passt zu „${suche.trim()}“.`
                            : nurOffen
                                ? "Alles in dieser Auswahl ist erledigt."
                                : "In dieser Auswahl gibt es keine Lektion." }), _jsx("button", { onClick: leeren, children: "Filter leeren" })] })) : (gezeigt.map((f) => (_jsxs("section", { className: "lernen-fach", "aria-label": f.titel, children: [gezeigt.length > 1 && _jsx("h2", { className: "lernen-fach-titel", children: f.titel }), f.kapitel.map((k) => {
                        const Kopf = gezeigt.length > 1 ? "h3" : "h2";
                        return (_jsxs("section", { className: "lernen-kapitel", "aria-label": k.titel, children: [_jsxs(Kopf, { className: "lernen-kapitel-titel", children: [k.nr !== null && _jsx("span", { className: "nr", children: k.nr }), _jsx("span", { className: "lernen-kapitel-name", children: k.titel }), _jsx("span", { className: "klein gedaempft lernen-kapitel-zahl", children: k.eintraege.length === 1 ? "1 Lektion" : `${k.eintraege.length} Lektionen` })] }), nachThema(k.eintraege).map((b) => (_jsx(ThemaTeil, { b: b, offenErzwungen: gefiltert, aufgabenErzwungen: suche.trim() !== "" || art === "aufgaben" || art === "altaufgaben", laeuftId: laufend?.lektion, onWaehle: onWaehle, onUmbenennen: onUmbenennen }, b.thema?.id ?? "ohne")))] }, k.schluessel));
                    })] }, f.id))))] }));
}
/**
 * A topic of a chapter: one line with its number once, title, count and how many are done, that
 * folds; below it the learning paths, then the exercises and old tasks as a folded group.
 */
function ThemaTeil({ b, offenErzwungen, aufgabenErzwungen, laeuftId, onWaehle, onUmbenennen }) {
    const [zu, setZu] = useState(false);
    const [aufgabenOffen, setAufgabenOffen] = useState(false);
    const alle = [...b.pfade, ...b.aufgaben];
    const fertig = erledigt(alle);
    const liste = (eintraege) => (_jsx("ol", { className: "lernen-liste", children: eintraege.map((e) => (_jsx(Zeile, { e: e, laeuft: laeuftId === e.lektion.id, onWaehle: () => onWaehle(e.lektion, e), onUmbenennen: onUmbenennen && ((titel) => onUmbenennen(e.lektion, titel)) }, e.lektion.id))) }));
    const aufgaben = b.aufgaben.length > 0 &&
        (() => {
            const offen = aufgabenOffen || aufgabenErzwungen;
            return (_jsxs("div", { className: "lernen-aufgaben", children: [_jsxs("button", { className: "lernen-gruppe-kopf klein", "aria-expanded": offen, onClick: () => setAufgabenOffen(!offen), children: [_jsx("span", { "aria-hidden": "true", children: offen ? "▾" : "▸" }), "\u00DCbungen und Altaufgaben", _jsx("span", { className: "gedaempft", children: b.aufgaben.length })] }), offen && liste(b.aufgaben)] }));
        })();
    if (!b.thema) {
        return (_jsxs(_Fragment, { children: [liste(b.pfade), aufgaben] }));
    }
    const offen = !zu || offenErzwungen;
    return (_jsxs("div", { className: "lernen-thema", children: [_jsxs("button", { className: "lernen-gruppe-kopf lernen-thema-kopf", "aria-expanded": offen, onClick: () => setZu(offen), children: [_jsx("span", { "aria-hidden": "true", children: offen ? "▾" : "▸" }), _jsx("span", { className: "nr", children: b.nummer }), _jsx("span", { className: "lernen-thema-name", children: b.thema.titel }), _jsxs("span", { className: "klein gedaempft lernen-kapitel-zahl", children: [alle.length === 1 ? "1 Lektion" : `${alle.length} Lektionen`, fertig > 0 && `, ${fertig} erledigt`] })] }), offen && (_jsxs(_Fragment, { children: [b.pfade.length > 0 && liste(b.pfade), aufgaben] }))] }));
}
/** A pencil drawn in the text color, for the quiet "change the title" button. */
function Stift() {
    return (_jsx("svg", { width: "14", height: "14", viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false", children: _jsx("path", { d: "M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z", fill: "none", stroke: "currentColor", strokeWidth: "1.4", strokeLinejoin: "round" }) }));
}
function Zeile({ e, laeuft, onWaehle, onUmbenennen }) {
    const [aendern, setAendern] = useState(false);
    const stiftRef = useRef(null);
    const l = e.lektion;
    // Imported lessons belong to their source and stay read-only in the app.
    const umbenennbar = onUmbenennen && !l.herkunft;
    const rolle = rollenWort(l);
    // The topic is named only where it says more than the lesson title.
    const themaAnders = e.thema && !rolle && !sagtNichtsNeues(e.thema.titel, l.titel) ? e.thema.titel : null;
    return (_jsxs("li", { className: laeuft ? "lektion-zeile laeuft" : "lektion-zeile", children: [_jsxs("span", { className: "lektion-zeile-text", children: [aendern && umbenennbar ? (_jsx(Bearbeitfeld, { name: `Titel von ${l.titel}`, wert: l.titel, className: "lektion-zeile-feld", autoFokus: true, onSpeichern: onUmbenennen, onEnde: () => {
                            setAendern(false);
                            requestAnimationFrame(() => stiftRef.current?.focus());
                        } })) : (_jsx("button", { className: "lektion-zeile-titel", "data-testid": "lektion-waehlen", onClick: onWaehle, "aria-current": laeuft ? "true" : undefined, children: l.titel })), (rolle || themaAnders || laeuft) && (_jsxs("span", { className: "klein gedaempft lektion-zeile-info", children: [laeuft && _jsx("span", { className: "status status-laeuft", children: "l\u00E4uft gerade" }), [rolle, themaAnders].filter(Boolean).join(", ")] }))] }), _jsxs("span", { className: "lektion-zeile-ende", children: [umbenennbar && !aendern && (_jsx("button", { ref: stiftRef, className: "lektion-stift", "aria-label": `Titel von „${l.titel}“ ändern`, title: "Titel \u00E4ndern", onClick: () => setAendern(true), children: _jsx(Stift, {}) })), _jsx("span", { className: "klein gedaempft lektion-zeile-dauer", children: l.dauer_min !== null ? `${l.dauer_min} min` : "" })] })] }));
}
