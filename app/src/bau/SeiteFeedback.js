import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { ANSICHTEN } from "../layout/ansichten";
import { feedbackListe } from "../einstellungen/befehle";
import { ansichtText, ART_NAME, fehlerText, STATUS, teileFeedbacks, zeitpunktText } from "../einstellungen/meldungen";
import { SEITEN } from "../einstellungen/seiten";
import { neuigkeitTitel } from "../neu/logik";
import { BAU_SEITEN } from "./seiten";
import { rang, SortKopf, sortiert, zeitwert } from "./tabelle";
function titelVon(id) {
    return ANSICHTEN.find((a) => a.id === id)?.titel ?? SEITEN.find((s) => s.id === id)?.titel ?? BAU_SEITEN.find((s) => s.id === id)?.titel;
}
// The workflow order of `FeedbackStatus`, for sorting by status.
const STATUS_REIHE = Object.keys(STATUS);
/** Where a feedback points: the view, and a feature or novelty it is about. */
function bezugText(f) {
    return [
        f.ansicht && ansichtText(f.ansicht, titelVon),
        f.feature && `Feature ${f.unterpunkt ? `${f.feature} › ${f.unterpunkt}` : f.feature}`,
        f.neuerung && `Neuerung: ${neuigkeitTitel(f.neuerung) ?? f.neuerung}`,
    ]
        .filter(Boolean)
        .join(" · ");
}
function FeedbackZeile({ f, jetzt }) {
    const status = STATUS[f.status];
    return (_jsxs("tr", { className: "mein-feedback", "data-testid": "mein-feedback", "data-status": f.status, children: [_jsx("td", { className: "bau-datum", children: f.erstellt ? zeitpunktText(f.erstellt, jetzt) : "ohne Datum" }), _jsx("td", { className: "bau-text", children: _jsxs("details", { children: [_jsxs("summary", { children: [f.art && _jsx("span", { className: "art-chip", children: ART_NAME[f.art] ?? f.art }), " ", f.titel] }), _jsx("p", { children: f.text ?? f.titel })] }) }), _jsx("td", { className: "klein gedaempft", children: bezugText(f) }), _jsx("td", { children: _jsx("span", { className: `status ${status.klasse}`, children: status.name }) }), _jsx("td", { className: "bau-antwort", children: f.antwort && (_jsxs(_Fragment, { children: [_jsx("p", { children: f.antwort }), f.antwort_am && _jsx("span", { className: "klein gedaempft", children: zeitpunktText(f.antwort_am, jetzt) })] })) })] }));
}
function FeedbackTabelle({ liste, jetzt, sortierung, onSortiere, name }) {
    const zeilen = sortierung.spalte === "datum"
        ? sortiert(liste, (f) => zeitwert(f.erstellt), sortierung.ab)
        : sortiert(liste, (f) => rang(STATUS_REIHE, f.status), sortierung.ab);
    return (_jsx("div", { className: "bau-tabelle-huelle", children: _jsxs("table", { className: "blatt-tabelle bau-tabelle", "aria-label": name, children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx(SortKopf, { spalte: "datum", sortierung: sortierung, onSortiere: onSortiere, children: "Datum" }), _jsx("th", { scope: "col", children: "Text" }), _jsx("th", { scope: "col", children: "Bezug" }), _jsx(SortKopf, { spalte: "status", sortierung: sortierung, onSortiere: onSortiere, children: "Status" }), _jsx("th", { scope: "col", children: "Antwort der Leitung" })] }) }), _jsx("tbody", { children: zeilen.map((f) => (_jsx(FeedbackZeile, { f: f, jetzt: jetzt }, f.id))) })] }) }));
}
/** The tables from data: open ones first, done and dropped ones in a closed archive. */
export function FeedbackListe({ liste, jetzt }) {
    const [sortierung, setSortierung] = useState({ spalte: "datum", ab: true });
    const { offen, archiv } = teileFeedbacks(liste);
    if (liste.length === 0) {
        return (_jsxs("p", { className: "gedaempft", children: ["Noch keine Feedbacks. Schreib eines \u00FCber das runde Symbol unten rechts, mit ", _jsx("kbd", { children: "Strg+Umschalt+M" }), " oder mit ", _jsx("code", { children: "/feedback" }), " in Hans\u2019 Leiste."] }));
    }
    return (_jsxs(_Fragment, { children: [offen.length > 0 ? (_jsx(FeedbackTabelle, { liste: offen, jetzt: jetzt, sortierung: sortierung, onSortiere: setSortierung, name: "Offene Feedbacks" })) : (_jsx("p", { className: "gedaempft", children: "Alles abgehakt. Erledigte und verworfene Feedbacks stehen im Archiv." })), archiv.length > 0 && (_jsxs("details", { className: "feedback-archiv", children: [_jsxs("summary", { children: ["Archiv ", _jsx("span", { className: "anzahl", children: archiv.length })] }), _jsx(FeedbackTabelle, { liste: archiv, jetzt: jetzt, sortierung: sortierung, onSortiere: setSortierung, name: "Archiv" })] }))] }));
}
export function SeiteFeedback() {
    const [stand, setStand] = useState({ art: "laedt" });
    const lade = useCallback(() => {
        let aktiv = true;
        feedbackListe().then((liste) => aktiv && setStand({ art: "da", liste }), (e) => aktiv && setStand({ art: "fehler", text: fehlerText(e) }));
        return () => {
            aktiv = false;
        };
    }, []);
    useEffect(lade, [lade]);
    const offen = stand.art === "da" ? teileFeedbacks(stand.liste).offen.length : null;
    return (_jsxs("section", { "aria-labelledby": "h-feedback", children: [_jsxs("h2", { id: "h-feedback", className: "mit-aktion", children: [_jsx(Hilfe, { name: "Meine Feedbacks", text: "Die Leitung tr\u00E4gt Status und Antwort beim Abarbeiten ein; nach einem Sync stehen sie hier. Abgehakte wandern ins Archiv.", children: "Meine Feedbacks" }), offen !== null && _jsxs("span", { className: "anzahl", children: [offen, " offen"] }), _jsx("button", { type: "button", className: "verweis", onClick: () => void lade(), children: "Neu lesen" })] }), stand.art === "laedt" && _jsx("p", { className: "gedaempft", children: "Feedbacks werden gelesen \u2026" }), stand.art === "fehler" && _jsx("p", { className: "fehler", children: stand.text }), stand.art === "da" && _jsx(FeedbackListe, { liste: stand.liste, jetzt: new Date() })] }));
}
