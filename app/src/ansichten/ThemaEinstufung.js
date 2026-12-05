import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { Fragment, useEffect, useState } from "react";
import { einstufungAuswerten, einstufungEingabePruefen, einstufungFragen, } from "../api";
import { Markdown } from "../markdown/Markdown";
import "./thema-einstufung.css";
const WORT = { gekonnt: "Gekonnt", unsicher: "Unsicher", fehlt: "Fehlt" };
const STATUS = {
    gekonnt: "status-geloest",
    unsicher: "status-hilfe",
    fehlt: "status-fehler",
};
function Urteil({ u }) {
    return _jsx("span", { className: `status ${STATUS[u]}`, children: WORT[u] });
}
/**
 * A short test before learning a topic: existing cards and tasks, one at a time. Choices and typed
 * numbers or formulas are checked by the core, the rest is the learner's own judgement after seeing
 * the answer. The core evaluates and recommends; this only asks and shows.
 */
export function ThemaEinstufung({ themaId, titel, onLernpfad, laden = einstufungFragen, pruefen = einstufungEingabePruefen, auswerten = einstufungAuswerten, }) {
    const [e, setE] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [nr, setNr] = useState(0);
    const [antworten, setAntworten] = useState([]);
    // The attempt at the current question; `gezeigt` once the answer is on screen.
    const [gewaehlt, setGewaehlt] = useState([]);
    const [eingabe, setEingabe] = useState("");
    const [geprueft, setGeprueft] = useState(null);
    const [gezeigt, setGezeigt] = useState(false);
    const [ergebnis, setErgebnis] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    useEffect(() => {
        let lebt = true;
        laden(themaId).then((x) => lebt && setE(x), (x) => lebt && setFehler(String(x)));
        return () => {
            lebt = false;
        };
    }, [themaId, laden]);
    const fragen = e?.fragen ?? [];
    const f = fragen[nr];
    const fertig = e !== null && nr >= fragen.length;
    function weiter(a) {
        const neueAntworten = a ? [...antworten, a] : antworten;
        if (a)
            setAntworten(neueAntworten);
        setGewaehlt([]);
        setEingabe("");
        setGeprueft(null);
        setGezeigt(false);
        setFehler(null);
        setNr((n) => n + 1);
        if (nr + 1 >= fragen.length && neueAntworten.length > 0) {
            auswerten(themaId, neueAntworten).then((r) => setErgebnis(r), (x) => setFehler(String(x)));
        }
    }
    async function eingabePruefen() {
        if (!f || eingabe.trim() === "" || laeuft)
            return;
        setLaeuft(true);
        try {
            const g = await pruefen(themaId, f.id, eingabe);
            setGeprueft(g);
            // Unreadable: the message says why, the learner types again.
            if (g.ergebnis)
                setGezeigt(true);
        }
        catch (x) {
            setFehler(String(x));
        }
        finally {
            setLaeuft(false);
        }
    }
    function neu() {
        setAntworten([]);
        setErgebnis(null);
        setFehler(null);
        setNr(0);
    }
    const rahmen = (inhalt) => (
    // Keys inside are for the test, not for moving through the topic list around it.
    _jsx("section", { className: "thema-einstufung", "data-testid": "thema-einstufung", "aria-label": `Einstufung zu ${titel}`, onKeyDown: (x) => x.stopPropagation(), children: inhalt }));
    if (fehler && !f) {
        return rahmen(_jsxs(_Fragment, { children: [_jsx("p", { className: "klein fehler", role: "alert", children: fehler }), _jsx("button", { onClick: neu, children: "Neu beginnen" })] }));
    }
    if (!e)
        return rahmen(_jsx("p", { className: "klein gedaempft", children: "Fragen werden gesucht \u2026" }));
    if (fragen.length === 0) {
        return rahmen(_jsx("p", { className: "klein gedaempft", children: "Zu diesem Thema gibt es noch keine Karten oder Aufgaben zum Einstufen." }));
    }
    if (fertig) {
        if (antworten.length === 0) {
            return rahmen(_jsxs(_Fragment, { children: [_jsx("p", { className: "klein gedaempft", children: "Keine Frage beantwortet, es wurde nichts eingetragen." }), _jsx("button", { onClick: neu, children: "Neu beginnen" })] }));
        }
        if (!ergebnis)
            return rahmen(_jsx("p", { className: "klein gedaempft", children: "Wird ausgewertet \u2026" }));
        const { lernpfade, ueberspringen, grundlagen } = ergebnis.empfehlung;
        const pfad = (p, primaer = false) => (_jsx("li", { children: _jsx("button", { className: primaer ? "primaer" : "verweis", onClick: () => onLernpfad(p), children: p.titel }) }, p.id));
        return rahmen(_jsxs("div", { role: "status", children: [_jsx("span", { className: "etikett", children: "Ergebnis" }), _jsx("ul", { className: "einstufung-knoten", children: ergebnis.knoten.map((k) => (_jsxs("li", { children: [_jsx("span", { children: k.titel }), _jsx(Urteil, { u: k.ergebnis }), _jsx("span", { className: "klein gedaempft", children: k.geprueft ? "geprüft" : "selbst eingeschätzt" })] }, k.id))) }), grundlagen.length > 0 && (_jsxs(_Fragment, { children: [_jsx("span", { className: "etikett", children: "Zuerst die Grundlagen" }), _jsx("ul", { className: "einstufung-pfade", children: grundlagen.map((g) => (_jsxs("li", { children: [g.titel, g.lernpfade.length > 0 && _jsx("ul", { children: g.lernpfade.map((p) => pfad(p)) })] }, g.id))) })] })), lernpfade.length > 0 && (_jsxs(_Fragment, { children: [_jsx("span", { className: "etikett", children: "Lernen" }), _jsx("ul", { className: "einstufung-pfade", children: lernpfade.map((p, i) => pfad(p, i === 0 && grundlagen.length === 0)) })] })), ueberspringen.length > 0 && (_jsxs(_Fragment, { children: [_jsx("span", { className: "etikett", children: "Kannst du \u00FCberspringen" }), _jsx("ul", { className: "einstufung-pfade", children: ueberspringen.map((p) => pfad(p)) })] })), lernpfade.length === 0 && grundlagen.length === 0 && ueberspringen.length === 0 && (_jsx("p", { className: "klein gedaempft", children: "Zu den eingestuften Knoten gibt es keine Lernpfade." })), e.ohne_frage.length > 0 && (_jsxs("p", { className: "klein gedaempft", children: ["Ohne Frage: ", e.ohne_frage.map((k) => k.titel).join(", ")] })), _jsx("button", { onClick: neu, children: "Neu einstufen" })] }));
    }
    const mitOptionen = f.optionen.length > 0;
    return rahmen(_jsxs(Fragment, { children: [_jsxs("div", { className: "einstufung-kopf", children: [_jsx("span", { className: "etikett", children: "Einstufung" }), _jsxs("span", { className: "klein gedaempft", children: ["Frage ", nr + 1, " von ", fragen.length] })] }), _jsx("div", { className: "einstufung-frage", children: _jsx(Markdown, { text: f.frage }) }), mitOptionen && (_jsxs("fieldset", { className: "einstufung-optionen", disabled: gezeigt, children: [_jsx("legend", { className: "klein gedaempft", children: "Alle richtigen w\u00E4hlen" }), f.optionen.map((o) => (_jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: gewaehlt.includes(o.index), onChange: (x) => setGewaehlt((g) => (x.target.checked ? [...g, o.index] : g.filter((i) => i !== o.index))) }), _jsx(Markdown, { text: o.text })] }, o.index)))] })), f.eingabe && (_jsxs("form", { className: "einstufung-eingabe", onSubmit: (x) => {
                    x.preventDefault();
                    void eingabePruefen();
                }, children: [_jsx("input", { "aria-label": "Dein Ergebnis", placeholder: "Ergebnis mit Einheit, z. B. 2 m", value: eingabe, disabled: gezeigt, autoFocus: true, onChange: (x) => {
                            setEingabe(x.target.value);
                            setGeprueft(null);
                        } }), !gezeigt && (_jsx("button", { type: "submit", className: "primaer", disabled: eingabe.trim() === "" || laeuft, children: "Pr\u00FCfen" }))] })), geprueft && !geprueft.ergebnis && (_jsx("p", { className: "klein fehler", role: "alert", children: geprueft.meldung ?? "Die Eingabe ist nicht lesbar." })), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), gezeigt && (_jsxs("div", { className: "einstufung-antwort", role: "status", children: [geprueft?.ergebnis && _jsx(Urteil, { u: geprueft.ergebnis }), geprueft?.meldung && _jsx("span", { className: "klein", children: geprueft.meldung }), f.antwort && _jsx(Markdown, { text: f.antwort })] })), _jsxs("div", { className: "einstufung-knoepfe", children: [!gezeigt && !f.eingabe && (_jsx("button", { className: "primaer", autoFocus: !mitOptionen, onClick: () => setGezeigt(true), children: mitOptionen ? "Prüfen" : "Antwort zeigen" })), gezeigt && mitOptionen && (_jsx("button", { className: "primaer", autoFocus: true, onClick: () => weiter({ frage: f.id, gewaehlt }), children: "Weiter" })), gezeigt && f.eingabe && (_jsx("button", { className: "primaer", autoFocus: true, onClick: () => weiter({ frage: f.id, eingabe }), children: "Weiter" })), gezeigt && !mitOptionen && !f.eingabe && (_jsx("div", { role: "group", "aria-label": "Wie gut konntest du es?", className: "einstufung-urteil", children: ["gekonnt", "unsicher", "fehlt"].map((u, i) => (_jsx("button", { autoFocus: i === 0, onClick: () => weiter({ frage: f.id, einschaetzung: u }), children: WORT[u] }, u))) })), !gezeigt && (_jsx("button", { className: "verweis", onClick: () => weiter(null), children: "\u00DCberspringen" }))] })] }, f.id));
}
