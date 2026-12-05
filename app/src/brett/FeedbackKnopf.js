import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { SymbolBild } from "../design/SymbolBild";
import { useState } from "react";
import { sendeAnTutor } from "../tutor/anfrage";
import { feedbackKnopf } from "./api";
import "./feedback-knopf.css";
const WAHL = [
    ["darstellung", "Darstellung"],
    ["erklaerung", "Erklärung"],
];
const URTEIL = [
    [true, "gut"],
    [false, "nicht gut"],
];
/** Arts drawn without a frame: there the button sits outside at the top right, not on the content. A sketch (`pfad`) has its frame. */
const OHNE_RAHMEN = new Set(["text", "formel", "zeile", "strich"]);
/** `gerahmt`: the formulas and notes `rahmenTitel` puts on a tile with frame and title. */
export const frei = (el, gerahmt) => OHNE_RAHMEN.has(el.art) && !gerahmt.has(el.id);
/** After „gut“ without a sentence: no rule, the click is only kept in the history (18. 11.). */
export const GESAMMELT = "Danke, im Verlauf gesammelt.";
/** Where the rule now holds, in words. */
export const gemerktBei = (art) => (art ? `Gemerkt für Blöcke der Art „${art.replace(/_/g, " ")}“.` : "Gemerkt für alle Blöcke.");
/**
 * `brett` is read when the button opens: in the tutor window the board on screen changes. Without
 * one there is nothing to log at, so the panel points to the big button.
 */
export function FeedbackKnopf({ brett, kachel, aussen = false }) {
    const [offen, setOffen] = useState(null);
    const [gut, setGut] = useState(null);
    const [betrifft, setBetrifft] = useState(null);
    // The rule after "nicht gut" at a tile: he offers to redraw it with that rule (design).
    const [neu, setNeu] = useState(null);
    const [text, setText] = useState("");
    const [meldung, setMeldung] = useState(null);
    const [schickt, setSchickt] = useState(false);
    const wofuer = kachel ? "zu dieser Kachel" : "zu dem, was der Tutor sagt";
    const zu = () => {
        setOffen(null);
        setGut(null);
        setBetrifft(null);
        setText("");
        setMeldung(null);
        setNeu(null);
    };
    const neuZeichnen = () => {
        // Sent like a question in Hans' bar; without an open bar he hears nothing, so say so.
        const ok = sendeAnTutor({ aktion: "weiter", text: `Zeichne die Kachel ${kachel} bitte gleich neu, nach der neuen Regel: ${neu}` });
        setNeu(null);
        if (!ok)
            setMeldung("Der Tutor ist gerade nicht offen.");
    };
    const senden = async () => {
        if (!offen?.brett || gut === null || !betrifft || schickt)
            return;
        setSchickt(true);
        try {
            const r = await feedbackKnopf(offen.brett, kachel, gut, betrifft, text);
            setText("");
            setGut(null);
            setBetrifft(null);
            setMeldung(r ? gemerktBei(r.erklaerart) : GESAMMELT);
            setNeu(r && kachel && !gut ? r.regel : null);
        }
        catch (f) {
            setMeldung(String(f));
        }
        finally {
            setSchickt(false);
        }
    };
    return (
    // In the tutor window it looks like the buttons beside it and opens upwards.
    _jsxs("span", { className: kachel ? (aussen ? "feedback-knopf aussen" : "feedback-knopf") : "feedback-knopf im-fenster", children: [_jsx("button", { type: "button", className: kachel ? "feedback-knopf-auf" : "tutor-symbol", "aria-label": `Feedback ${wofuer}`, title: `Feedback ${wofuer}`, "aria-expanded": !!offen, onClick: () => (offen ? zu() : setOffen({ brett: brett() })), children: _jsx(SymbolBild, { name: "feedback", groesse: 16 }) }), offen && (_jsxs("div", { className: "feedback-feld", role: "dialog", "aria-label": `Feedback ${wofuer}`, 
                // Keys typed here are the panel's, not the board's (Enter would go on, Esc leave the board).
                onKeyDown: (e) => {
                    e.stopPropagation();
                    if (e.key === "Escape")
                        zu();
                }, children: [offen.brett ? (_jsxs("form", { onSubmit: (e) => {
                            e.preventDefault();
                            void senden();
                        }, children: [_jsx("div", { className: "feedback-wahl", children: URTEIL.map(([k, wort]) => (_jsx("button", { type: "button", "aria-pressed": gut === k, onClick: () => setGut(k), children: wort }, wort))) }), _jsx("div", { className: "feedback-wahl", children: WAHL.map(([k, wort]) => (_jsx("button", { type: "button", "aria-pressed": betrifft === k, onClick: () => setBetrifft(k), children: wort }, k))) }), _jsx("input", { "aria-label": "Was genau?", placeholder: "Was genau? (ein Satz, wenn du willst)", value: text, maxLength: 280, autoFocus: true, onChange: (e) => setText(e.target.value) }), _jsx("div", { className: "feedback-senden", children: _jsx("button", { type: "submit", className: "primaer", disabled: gut === null || !betrifft || schickt, children: "Senden" }) })] })) : (_jsx("p", { className: "gedaempft", children: "Kein Whiteboard offen. F\u00FCr alles andere gibt es den gro\u00DFen Feedback-Knopf." })), meldung && (_jsx("p", { className: "feedback-meldung", role: "status", children: meldung })), neu && (_jsxs("div", { className: "feedback-neu", children: [_jsx("p", { children: "Soll ich die Kachel gleich neu zeichnen?" }), _jsxs("div", { className: "feedback-wahl", children: [_jsx("button", { type: "button", className: "primaer", onClick: neuZeichnen, children: "Ja" }), _jsx("button", { type: "button", onClick: () => setNeu(null), children: "Sp\u00E4ter" })] })] }))] }))] }));
}
