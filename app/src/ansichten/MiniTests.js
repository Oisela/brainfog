import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { useRef, useState } from "react";
import { miniAntworten, miniBeenden, miniStarten, } from "../api";
import { Hilfe } from "../design/Hilfe";
import { Markdown } from "../markdown/Markdown";
import { datumText, miniText } from "./pruefungen-darstellung";
/** A running test, one question at a time. The answer and its right options come from the core. */
function Durchlauf({ test, onEnde, }) {
    const [i, setI] = useState(0);
    const [gewaehlt, setGewaehlt] = useState([]);
    const [antwort, setAntwort] = useState(null);
    const [fehler, setFehler] = useState(null);
    // The ref blocks a second click before React has drawn the disabled button.
    const [prueft, setPrueft] = useState(false);
    const prueftRef = useRef(false);
    const frage = test.fragen[i];
    if (!frage)
        return null;
    function waehle(index) {
        if (antwort)
            return;
        setGewaehlt((alt) => {
            if (!frage?.mehrfach)
                return [index];
            return alt.includes(index) ? alt.filter((x) => x !== index) : [...alt, index];
        });
    }
    async function pruefen(weissNicht) {
        if (!frage || prueftRef.current)
            return;
        prueftRef.current = true;
        setPrueft(true);
        try {
            setAntwort(await miniAntworten(test.sitzung, frage.karte, weissNicht ? [] : gewaehlt, weissNicht));
            setFehler(null);
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            prueftRef.current = false;
            setPrueft(false);
        }
    }
    async function ende() {
        try {
            onEnde(await miniBeenden(test.sitzung));
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    function weiter() {
        if (i + 1 >= test.fragen.length) {
            void ende();
            return;
        }
        setI(i + 1);
        setGewaehlt([]);
        setAntwort(null);
    }
    return (_jsxs("div", { className: "mini-frage stapel", "aria-live": "polite", children: [_jsxs("p", { className: "gedaempft klein", children: ["Frage ", i + 1, " von ", test.fragen.length, frage.thema_titel && ` · ${frage.thema_titel}`, frage.mehrfach && " · mehrere richtig"] }), _jsx(Markdown, { text: frage.frage }), _jsx("ul", { className: "mini-optionen", children: frage.optionen.map((o) => {
                    const istGewaehlt = gewaehlt.includes(o.index);
                    const richtig = antwort ? antwort.richtige.includes(o.index) : false;
                    const klasse = `mini-option${antwort ? (richtig ? " richtig" : istGewaehlt ? " falsch" : "") : ""}`;
                    return (_jsxs("li", { children: [_jsxs("button", { className: klasse, "aria-pressed": istGewaehlt, disabled: Boolean(antwort), onClick: () => waehle(o.index), children: [antwort && (richtig || istGewaehlt) && (_jsx("span", { className: "mini-option-symbol", "aria-hidden": "true", children: richtig ? "✓" : "✗" })), _jsx(Markdown, { text: o.text })] }), antwort && (richtig || istGewaehlt) && (_jsx("span", { className: richtig ? "status status-geloest" : "status status-fehler", children: richtig ? (istGewaehlt ? "richtig" : "richtig, nicht gewählt") : "falsch gewählt" }))] }, o.index));
                }) }), antwort && (_jsxs("div", { className: "stapel", children: [_jsx("p", { children: antwort.richtig ? "Richtig." : "Nicht ganz." }), antwort.erklaerung && _jsx(Markdown, { text: antwort.erklaerung })] })), _jsxs("div", { className: "mini-aktionen", children: [antwort ? (_jsx("button", { className: "primaer", onClick: weiter, children: i + 1 < test.fragen.length ? "Weiter" : "Auswertung" })) : (_jsxs(_Fragment, { children: [_jsx("button", { className: "primaer", disabled: prueft || gewaehlt.length === 0, onClick: () => void pruefen(false), children: "Pr\u00FCfen" }), _jsx("button", { disabled: prueft, onClick: () => void pruefen(true), children: "Wei\u00DF ich nicht" })] })), _jsx("button", { onClick: () => void ende(), children: "Beenden" })] }), fehler && _jsx("p", { className: "fehler", children: fehler })] }));
}
/** Mini-tests: a step of their own before the big exams. Free topics come from the core. */
export function MiniTests({ fachId, stand, onFertig, }) {
    const [test, setTest] = useState(null);
    const [thema, setThema] = useState("");
    const [ergebnis, setErgebnis] = useState(null);
    const [fehler, setFehler] = useState(null);
    if (stand.frei.length === 0 && stand.warten.length === 0)
        return null;
    async function starte() {
        try {
            setErgebnis(null);
            setFehler(null);
            setTest(await miniStarten(fachId, thema || null));
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const zuletzt = ergebnis ?? stand.zuletzt;
    return (_jsxs("section", { className: "stapel mini-tests", "aria-label": "Einzelne Aufgaben", children: [_jsx("h3", { children: _jsx(Hilfe, { name: "Einzelne Aufgaben", text: "Kurz Multiple Choice, bevor du eine ganze Pr\u00FCfung rechnest. Die Ergebnisse z\u00E4hlen wie Karten.", children: "Einzelne Aufgaben" }) }), test ? (_jsx(Durchlauf, { test: test, onEnde: (e) => {
                    setTest(null);
                    setErgebnis(e);
                    onFertig();
                } })) : (_jsxs(_Fragment, { children: [zuletzt && (_jsxs("p", { className: "klein", children: [ergebnis ? "Dieser Test" : `Zuletzt (${datumText(zuletzt.am)})`, ": ", miniText(zuletzt), zuletzt.haken.length > 0 && `. Hakt bei: ${zuletzt.haken.join(", ")}`] })), stand.frei.length > 0 && (_jsxs("div", { className: "mini-start", children: [stand.frei.length > 1 && (_jsxs("select", { "aria-label": "Thema des Mini-Tests", value: thema, onChange: (e) => setThema(e.target.value), children: [_jsx("option", { value: "", children: "Alle freien Themen" }), stand.frei.map((t) => (_jsx("option", { value: t.thema, children: t.titel }, t.thema)))] })), _jsx("button", { onClick: () => void starte(), children: "Mini-Test starten" })] })), stand.warten.length > 0 && (_jsxs("p", { className: "gedaempft klein", children: ["Multiple Choice gibt es nur zu einem bekannten Thema. Noch nicht:", " ", stand.warten.map((t) => t.titel).join(", ")] }))] })), fehler && _jsx("p", { className: "fehler", children: fehler })] }));
}
