import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Fragment, useEffect, useRef, useSyncExternalStore } from "react";
import { Formeltext } from "../../markdown/Formeltext";
import { ModellZeile } from "../ModellZeile";
import { TutorAntwort } from "../TutorAntwort";
import { useZielOeffnen, zielKnopf, zielName } from "../../steuerung/ziel";
import { legeVor } from "../anfrage";
import { BlattBereich, useFreiStand } from "./BlattBereich";
import "../tutor.css";
import "./frei.css";
/** What the tutor recommends, as a button. The core checked the target and set the level. */
export function KarteZeile({ karte }) {
    const { oeffne, fehler } = useZielOeffnen();
    const name = zielName(karte.ziel);
    return (_jsxs("li", { className: "klick-karte", "data-testid": "klick-karte", children: [_jsxs("span", { className: "klick-karte-text", children: [name && (_jsx("span", { children: _jsx(Formeltext, { text: name }) })), karte.warum && _jsx("span", { className: "klein gedaempft", children: karte.warum })] }), _jsxs("button", { className: "primaer", onClick: () => void oeffne(karte.ziel, karte.stufe), children: [zielKnopf(karte.ziel), karte.stufe && _jsxs("span", { className: "modus-zeichen", children: [" ", karte.stufe] })] }), fehler && (_jsx("span", { className: "fehler klein", role: "alert", children: fehler }))] }));
}
/** A write the tutor proposed: nothing has happened yet, the click decides. */
function VorhabenZeile({ v, onJa, onNein }) {
    return (_jsxs("li", { className: "klick-karte", "data-testid": "vorhaben", children: [_jsxs("span", { className: "klick-karte-text", children: [_jsx("span", { children: v.titel }), _jsx("span", { className: "klein gedaempft", children: v.vorschau })] }), _jsxs("span", { className: "zeile-knoepfe", children: [_jsx("button", { className: "primaer", onClick: onJa, children: "In den Eingang" }), _jsx("button", { onClick: onNein, children: "Verwerfen" })] })] }));
}
const VORSCHLAEGE = [
    "Welche Tastenkürzel gibt es?",
    "Wie funktioniert das Wiederholen?",
    "Wie reiche ich ein Übungsblatt ein?",
];
/** The talk with the free tutor on its page; asked is in Hans' bar below (`HansLeiste`). */
export function FreiPanel({ steuerung }) {
    const z = useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
    useFreiStand(steuerung);
    const stand = z.stand;
    const bereit = !!stand?.bereit;
    const laeuft = z.frage !== null;
    const gespraech = useRef(null);
    const hatWas = !!stand && stand.verlauf.length + (laeuft ? 1 : 0) + z.karten.length + z.vorhaben.length > 0;
    // The newest answer stays in view, cards included.
    useEffect(() => {
        const ol = gespraech.current;
        if (ol)
            ol.scrollTop = ol.scrollHeight;
    }, [stand?.verlauf.length, z.frage, z.live, z.karten.length, z.vorhaben.length]);
    return (_jsxs("section", { className: `${bereit ? "tutor" : "tutor grau"} tutor-seite`, "aria-label": "Tutor frei fragen", children: [!stand && _jsx("p", { className: "gedaempft", children: "Tutor l\u00E4dt \u2026" }), stand && !hatWas && (_jsxs("div", { className: "tutor-start-info", "data-testid": "tutor-start-info", children: [_jsx("p", { className: "gedaempft klein", children: "Frag frei zum Lernstoff oder zur Bedienung der App (Tastenk\u00FCrzel, Ansichten, Abl\u00E4ufe)." }), _jsx("div", { className: "tutor-vorschlaege", children: VORSCHLAEGE.map((v) => (_jsx("button", { type: "button", className: "tutor-vorschlag-chip", disabled: !bereit || laeuft, onClick: () => legeVor(v), children: v }, v))) })] })), stand && hatWas && (_jsxs("ol", { className: "tutor-verlauf", ref: gespraech, children: [stand.verlauf.map((a, i) => (_jsxs(Fragment, { children: [_jsxs("li", { children: [_jsx("p", { className: "tutor-frage", children: a.frage }), _jsx(TutorAntwort, { text: a.antwort })] }), _jsx(ModellZeile, { meldung: stand.meldungen?.[i] ?? (i === stand.verlauf.length - 1 ? z.meldung : null) })] }, i))), laeuft && (_jsxs("li", { "aria-live": "polite", "aria-busy": "true", children: [_jsx("p", { className: "tutor-frage", children: z.frage }), z.live ? _jsx(TutorAntwort, { text: z.live }) : _jsx("p", { className: "gedaempft", children: "\u2026" })] })), _jsx(Angebote, { steuerung: steuerung })] })), _jsx(BlattBereich, { steuerung: steuerung }), stand?.verbindung && (_jsx("p", { className: "gedaempft klein tutor-verbindung", "data-testid": "frei-verbindung", children: stand.verbindung }))] }));
}
/** Cards and proposals of the last answer, as items of a talk; on the page and on Hans' card. */
export function Angebote({ steuerung }) {
    const z = useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
    return (_jsxs(_Fragment, { children: [z.karten.length > 0 && (_jsx("li", { children: _jsx("ul", { className: "klick-karten", children: z.karten.map((k, i) => (_jsx(KarteZeile, { karte: k }, i))) }) })), z.vorhaben.length > 0 && (_jsx("li", { children: _jsx("ul", { className: "klick-karten", children: z.vorhaben.map((v) => (_jsx(VorhabenZeile, { v: v, onJa: () => void steuerung.vorhabenAusfuehren(v.id), onNein: () => void steuerung.vorhabenVerwerfen(v.id) }, v.id))) }) }))] }));
}
