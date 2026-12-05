import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { meldeStartseite } from "../buehne/zustand";
import { laufText, STUFEN_SATZ, stufenName } from "./spieler-darstellung";
import { Markdown } from "../markdown/Markdown";
const STUFEN = ["C", "H", "A"];
/** How deep the hour goes: name and one sentence (the same words the tutor gets, `Tiefe::satz`). */
const TIEFEN = [
    { tiefe: "voll", name: "Voll", satz: "Alles mit Herleitung." },
    { tiefe: "knapp", name: "Knapp", satz: "Nur die Kernideen." },
    { tiefe: "wichtigstes", name: "Nur das Wichtigste", satz: "Was eine Prüfung verlangt, ohne Herleitung." },
];
/**
 * Before a lesson starts: how to learn it. Three plain choices, one sentence each; the usual
 * level (from the progress log) is the main button. No stage colors: the letter names the mask,
 * the stages themselves are kept by the Lernzentrale for now.
 */
export function StartWahl({ lektion, ort, laufend, zeile = null, voraussetzungen = [], onKnoten, tiefeVorschlag = null, onStart, onWeiter, onZurueck }) {
    const selbst = laufend?.lektion === lektion.id;
    const andere = laufend && !selbst ? laufend : null;
    useEffect(() => {
        meldeStartseite(lektion.id);
        return () => meldeStartseite(null);
    }, [lektion.id]);
    // The suggestion arrives after the first render; until he picks himself it decides.
    const [eigene, setEigene] = useState(null);
    const tiefe = eigene ?? tiefeVorschlag?.tiefe ?? "voll";
    const meta = [ort, lektion.dauer_min !== null ? `etwa ${lektion.dauer_min} min` : null].filter(Boolean).join(", ");
    return (_jsxs("section", { className: "ansicht startwahl", "data-testid": "startwahl", "aria-labelledby": "startwahl-titel", children: [_jsxs("nav", { className: "brotkrumen klein", "aria-label": "Pfad", children: [_jsx("button", { className: "verweis", onClick: onZurueck, children: "Lektionen" }), _jsx("span", { "aria-hidden": "true", children: "/" }), _jsx("span", { "aria-current": "page", children: lektion.titel })] }), _jsxs("header", { className: "startwahl-kopf", children: [_jsx("h1", { id: "startwahl-titel", children: lektion.titel }), meta && _jsx("p", { className: "klein gedaempft", children: meta })] }), selbst && laufend && (_jsxs("div", { className: "weiterlernen", children: [_jsxs("div", { className: "weiterlernen-text", children: [_jsx("span", { className: "etikett", children: "L\u00E4uft gerade" }), _jsx("span", { className: "klein gedaempft", children: laufText(laufend) })] }), _jsx("button", { className: "primaer", onClick: onWeiter, autoFocus: true, children: "Weiterlernen" })] })), andere && (_jsxs("p", { className: "startwahl-hinweis klein", children: [_jsxs("span", { children: ["\u201E", andere.titel, "\u201C l\u00E4uft noch. Startest du hier, endet sie, offene Schritte bleiben einfach offen."] }), " ", _jsxs("button", { className: "verweis", onClick: onWeiter, children: ["Zur\u00FCck zu \u201E", andere.titel, "\u201C"] })] })), voraussetzungen.length > 0 && (_jsxs("section", { className: "startwahl-hinweis klein", "data-testid": "voraussetzungen", "aria-labelledby": "voraussetzungen-titel", children: [_jsx("h2", { id: "voraussetzungen-titel", className: "etikett", children: "Erst auffrischen" }), _jsx("p", { children: "Dieser Lernpfad setzt das voraus, und es sitzt noch nicht:" }), _jsx("ul", { children: voraussetzungen.map((v) => (_jsxs("li", { children: [_jsx("strong", { children: v.titel }), onKnoten && (_jsxs(_Fragment, { children: [" ", _jsx("button", { className: "verweis", onClick: () => onKnoten(v.knoten), children: "Im Gehirn ansehen" })] })), v.aussage && _jsx(Markdown, { text: v.aussage })] }, v.knoten))) })] })), _jsx("h2", { className: "startwahl-frage", children: selbst ? "Neu beginnen" : "Wie willst du lernen?" }), _jsxs("div", { className: "startwahl-tiefe", role: "group", "aria-label": "Tiefe w\u00E4hlen", children: [_jsx("span", { className: "etikett", children: "Wie tief?" }), _jsx("span", { className: "auswahl", children: TIEFEN.map((t) => (_jsx("button", { "aria-pressed": t.tiefe === tiefe, title: t.satz, onClick: () => setEigene(t.tiefe), children: t.name }, t.tiefe))) }), _jsxs("span", { className: "klein gedaempft", "data-testid": "tiefe-satz", children: [TIEFEN.find((t) => t.tiefe === tiefe)?.satz, tiefeVorschlag && tiefeVorschlag.tiefe === tiefe && eigene === null && ` ${tiefeVorschlag.grund} Der Plan schlägt das vor.`] })] }), _jsx("div", { className: "startwahl-optionen", role: "group", "aria-label": "Stufe w\u00E4hlen", children: STUFEN.map((s) => {
                    const haupt = !selbst && s === lektion.stufe;
                    return (_jsxs("button", { className: haupt ? "startwahl-option primaer" : "startwahl-option", "data-testid": `stufe-${s}`, onClick: () => onStart(s, tiefe), autoFocus: haupt, children: [_jsx("span", { className: "modus-zeichen", "aria-hidden": "true", children: s }), _jsxs("span", { className: "startwahl-text", children: [_jsx("span", { className: "startwahl-name", children: stufenName(s) }), _jsx("span", { className: "startwahl-satz", children: STUFEN_SATZ[s] })] })] }, s));
                }) }), zeile && (_jsx("p", { className: "gedaempft", role: "status", children: zeile }))] }));
}
