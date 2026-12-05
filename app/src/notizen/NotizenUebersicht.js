import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useMemo, useRef, useState } from "react";
import { gedanken } from "../sprache/gedanke";
import { auszug, datumKurz, gliedere, neuesteZuerst, passt } from "./liste";
const SICHTEN = [
    ["ordner", "Ordner"],
    ["faecher", "Fächer"],
];
/** The last pages written. A list of everything is what the tree in the sidebar is for. */
const ZULETZT = 30;
const FREI = { fach: null, thema: null };
function Zeile({ n, onOeffne }) {
    const text = auszug(n.text, undefined, n.titel);
    const datum = datumKurz(n.erstellt ?? n.geaendert);
    return (_jsx("li", { children: _jsxs("button", { className: "notiz-zeile", "data-testid": "notiz-zeile", onClick: () => onOeffne(n.id), children: [_jsx("span", { className: "notiz-zeile-titel", children: n.titel || "Ohne Titel" }), datum && _jsx("span", { className: "notiz-zeile-datum klein gedaempft", children: datum }), _jsx("span", { className: "notiz-zeile-auszug klein gedaempft", children: text || "Noch leer" })] }) }));
}
function Zeilen({ notizen, onOeffne }) {
    return (_jsx("ul", { className: "notiz-zeilen", children: notizen.map((n) => (
        // With the path: two files can claim one ID, and both have to show.
        _jsx(Zeile, { n: n, onOeffne: onOeffne }, `${n.id}:${n.pfad}`))) }));
}
function NichtLesbar({ kaputt }) {
    if (kaputt.length === 0)
        return null;
    return (_jsxs("details", { className: "notiz-rand", children: [_jsxs("summary", { className: "klein gedaempft", children: ["Nicht lesbar ", _jsx("span", { className: "anzahl", children: kaputt.length })] }), _jsx("ul", { className: "stapel", children: kaputt.map((k) => (_jsxs("li", { className: "klein", children: [_jsx("span", { className: "mono", children: k.pfad }), " ", _jsx("span", { className: "gedaempft", children: k.grund })] }, k.pfad))) })] }));
}
/** Rule 1 says this cannot be; it comes from a merge that kept both sides, or from a copy. */
function Doppelte({ doppelte }) {
    if (doppelte.length === 0)
        return null;
    return (_jsxs("details", { className: "notiz-rand", "data-testid": "notiz-doppelte", open: true, children: [_jsxs("summary", { className: "klein", children: ["Doppelte IDs ", _jsx("span", { className: "anzahl", children: doppelte.length })] }), _jsx("p", { className: "klein gedaempft", children: "Dieselbe Notiz liegt mehrfach im Vault. L\u00F6sche eine der Dateien oder gib ihr eine neue ID." }), _jsx("ul", { className: "stapel", children: doppelte.map((d) => (_jsx("li", { className: "klein", children: d.pfade.map((p) => (_jsx("div", { className: "mono", children: p }, p))) }, d.id))) })] }));
}
/** Every note: in the tree's view the last ones written, else subjects and fields first, then the free notes, the bin at the foot. */
export function NotizenUebersicht(props) {
    const { liste, faecher, sicht, onSicht, onOeffne, onAnlegen, onWiederherstellen, children } = props;
    const [suche, setSuche] = useState("");
    const [fehler, setFehler] = useState(null);
    const sucheRef = useRef(null);
    const treffer = useMemo(() => (liste?.notizen ?? []).filter((n) => passt(n, suche)), [liste, suche]);
    const gruppen = useMemo(() => gliedere(treffer, faecher), [treffer, faecher]);
    const zuletzt = useMemo(() => [...treffer].sort(neuesteZuerst), [treffer]);
    /** Made at once, no form in the middle (2. 11.): the page opens, its title is written there. */
    async function anlegen(ziel, titel = "Ohne Titel") {
        setFehler(null);
        try {
            await onAnlegen(titel, ziel);
        }
        catch (f) {
            setFehler(String(f));
        }
    }
    function onSucheTaste(e) {
        if (e.key === "Escape" && suche) {
            e.preventDefault();
            e.stopPropagation();
            setSuche("");
        }
        // Exactly one match: Enter opens it, so search and writing need no mouse.
        if (e.key === "Enter" && treffer.length === 1)
            onOeffne(treffer[0].id);
    }
    const ruft = suche.trim() !== "";
    return (_jsxs("section", { className: "ansicht notizen-liste", "data-testid": "notizen-liste", children: [_jsxs("header", { className: "ansicht-kopf", children: [_jsx("h1", { children: "Notizen" }), _jsxs("div", { className: "notiz-werkzeug", children: [_jsx("span", { className: "auswahl", role: "group", "aria-label": "Ordnung der Notizen", "data-testid": "notiz-sicht", children: SICHTEN.map(([s, wort]) => (_jsx("button", { "aria-pressed": s === sicht, "data-sicht": s, onClick: () => onSicht(s), children: wort }, s))) }), _jsxs("button", { "data-testid": "gedanke-sprechen", title: "Geht \u00FCberall in der App", onClick: () => gedanken.umschalten(), children: ["Gedanke sprechen ", _jsx("kbd", { children: "Alt+G" })] }), _jsx("button", { className: "primaer", "data-testid": "notiz-neu", onClick: () => void anlegen(FREI), children: "Neue Notiz" })] })] }), children, fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), liste === null ? (_jsx("p", { className: "gedaempft", children: "Notizen werden gelesen \u2026" })) : liste.notizen.length === 0 ? (_jsxs("p", { className: "gedaempft", children: ["Noch keine Notiz. Eine Notiz ist eine ganze Seite, die du selbst schreibst, mit Formeln und Links. Sie liegt als Markdown-Datei unter ", _jsx("span", { className: "mono", children: "notizen/" }), "."] })) : (_jsxs(_Fragment, { children: [_jsxs("div", { className: "lernen-werkzeug", role: "search", children: [_jsx("input", { ref: sucheRef, type: "search", className: "lernen-suche", "data-testid": "notiz-suche", "aria-label": "Notiz suchen", placeholder: "Suchen in Titel und Text", value: suche, onChange: (e) => setSuche(e.target.value), onKeyDown: onSucheTaste }), _jsx("span", { className: "lernen-zahl klein gedaempft", role: "status", children: ruft ? `${treffer.length} von ${liste.notizen.length}` : liste.notizen.length })] }), treffer.length === 0 && (_jsxs("p", { className: "gedaempft", children: ["Keine Notiz passt.", " ", _jsxs("button", { className: "verweis", onClick: () => void anlegen(FREI, suche.trim()), children: ["Neue Notiz \u201E", suche.trim(), "\u201C"] })] })), sicht === "ordner" && treffer.length > 0 && (_jsxs("section", { className: "notiz-fach", "data-testid": "notiz-zuletzt", "aria-label": ruft ? "Treffer" : "Zuletzt geändert", children: [_jsx("header", { className: "notiz-gruppe-kopf", children: _jsx("h2", { children: ruft ? "Treffer" : "Zuletzt geändert" }) }), _jsx(Zeilen, { notizen: ruft ? zuletzt : zuletzt.slice(0, ZULETZT), onOeffne: onOeffne })] })), sicht === "faecher" && gruppen.gedanken.length > 0 && (_jsxs("section", { className: "notiz-fach", "data-testid": "notiz-gedanken", "aria-label": "Gedanken", children: [_jsx("header", { className: "notiz-gruppe-kopf", children: _jsx("h2", { children: "Gedanken" }) }), _jsx(Zeilen, { notizen: gruppen.gedanken, onOeffne: onOeffne })] })), (sicht === "faecher" ? gruppen.faecher : []).map((f) => (_jsxs("section", { className: "notiz-fach", "data-testid": "notiz-fach", "aria-label": f.titel, children: [_jsxs("header", { className: "notiz-gruppe-kopf", children: [_jsx("h2", { children: f.titel }), _jsx("button", { className: "verweis klein", onClick: () => void anlegen({ fach: f.id, thema: null }), children: "Neu hier" })] }), f.themen.map((t) => (_jsxs("div", { className: "notiz-thema", children: [_jsxs("header", { className: "notiz-gruppe-kopf", children: [_jsx("h3", { className: "etikett", children: t.titel }), t.id && (_jsx("button", { className: "verweis klein", onClick: () => void anlegen({ fach: f.id, thema: t.id }), children: "Neu hier" }))] }), _jsx(Zeilen, { notizen: t.notizen, onOeffne: onOeffne })] }, t.id ?? "ohne")))] }, f.id))), sicht === "faecher" && gruppen.frei.length > 0 && (_jsxs("section", { className: "notiz-fach", "data-testid": "notiz-frei", "aria-label": "Freie Notizen", children: [_jsx("header", { className: "notiz-gruppe-kopf", children: _jsx("h2", { children: "Freie Notizen" }) }), _jsx(Zeilen, { notizen: gruppen.frei, onOeffne: onOeffne })] }))] })), liste && liste.papierkorb.length > 0 && (_jsxs("details", { className: "notiz-rand", "data-testid": "notiz-papierkorb", children: [_jsxs("summary", { className: "klein gedaempft", children: ["Papierkorb ", _jsx("span", { className: "anzahl", children: liste.papierkorb.length })] }), _jsx("ul", { className: "stapel", children: liste.papierkorb.map((n) => (_jsxs("li", { className: "notiz-weg klein", children: [_jsx("span", { children: n.titel || "Ohne Titel" }), _jsx("button", { className: "verweis", onClick: () => onWiederherstellen(n.id), children: "Zur\u00FCckholen" })] }, n.id))) })] })), liste && _jsx(Doppelte, { doppelte: liste.doppelte }), liste && _jsx(NichtLesbar, { kaputt: liste.kaputt })] }));
}
