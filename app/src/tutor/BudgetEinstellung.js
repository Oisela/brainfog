import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { GespeichertMarke, useGespeichert } from "../einstellungen/gespeichert";
import { lies, loesche } from "../einstellungen/speicher";
import { BUDGET_ZIEL_KEY, zeitraumText } from "./gefuehrt/BudgetLink";
import { tutorBudget, tutorBudgetSetzen } from "./api";
/** Reads "12,50" and "12.50"; `null` for anything that is no amount. */
export function budgetAusEingabe(text) {
    const t = text.trim().replace(",", ".");
    if (!/^\d+(\.\d{1,2})?$/.test(t))
        return null;
    return Number(t);
}
/** The hard limit of the tutor, for all devices (`ki.json`). Stored when the field is left or a
 * period is picked, like every setting; there is no save button. */
export function BudgetEinstellung() {
    const { melde } = useGespeichert();
    const [stand, setStand] = useState(null);
    const [eingabe, setEingabe] = useState("");
    const [zeitraum, setZeitraum] = useState(null);
    const [meldung, setMeldung] = useState(null);
    const feld = useRef(null);
    useEffect(() => {
        let aktiv = true;
        tutorBudget().then((s) => {
            if (!aktiv)
                return;
            setStand(s);
            setEingabe(s.budget_usd.toFixed(2));
            setZeitraum(s.zeitraum);
            // Came here through "Budget einstellen": the field is what was looked for.
            if (lies(BUDGET_ZIEL_KEY)) {
                loesche(BUDGET_ZIEL_KEY);
                window.setTimeout(() => {
                    feld.current?.scrollIntoView?.({ block: "center" });
                    feld.current?.focus();
                }, 0);
            }
        }, () => { });
        return () => {
            aktiv = false;
        };
    }, []);
    if (!stand)
        return null;
    const vorher = stand;
    async function speichere(betrag, zr) {
        const usd = budgetAusEingabe(betrag);
        if (usd === null) {
            setMeldung({ text: "Bitte einen Betrag in Dollar eintragen, z. B. 10 oder 12,50.", fehler: true });
            return;
        }
        if (usd === vorher.budget_usd && zr === vorher.zeitraum)
            return;
        try {
            const neu = await tutorBudgetSetzen(usd, zr);
            setStand(neu);
            setEingabe(neu.budget_usd.toFixed(2));
            setMeldung(null);
            melde("budget");
        }
        catch (err) {
            setMeldung({ text: String(err), fehler: true });
        }
    }
    return (_jsxs("div", { className: "einstellung", "data-testid": "tutor-budget", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx(Hilfe, { name: "Budget des Tutors", text: "Harte Grenze f\u00FCr alle Ger\u00E4te, in Dollar, pro Woche (ab Montag), pro Monat (ab dem 1.) oder insgesamt. Mit Woche oder Monat gilt sie zu Beginn jedes Zeitraums von vorn. Ein Aufruf, der nicht mehr hineinpasst, l\u00E4uft nicht.", children: _jsx("label", { className: "einstellung-name", htmlFor: "tutor-budget", children: "Budget des Tutors" }) }), _jsx("span", { className: "klein gedaempft", children: `Noch ${stand.rest_usd.toFixed(2)} $${zeitraumText(stand.zeitraum)}, ausgegeben ${stand.ausgegeben_usd.toFixed(2)} $.` }), meldung && (_jsx("span", { className: meldung.fehler ? "klein fehler" : "klein gedaempft", role: "status", children: meldung.text }))] }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: "budget" }), _jsxs("span", { className: "minuten-feld", children: [_jsx("input", { id: "tutor-budget", ref: feld, inputMode: "decimal", autoComplete: "off", value: eingabe, onChange: (e) => {
                                    setEingabe(e.target.value);
                                    setMeldung(null);
                                }, onBlur: () => void speichere(eingabe, zeitraum), onKeyDown: (e) => e.key === "Enter" && void speichere(eingabe, zeitraum) }), _jsx("span", { className: "gedaempft", children: "$" })] }), _jsxs("select", { "aria-label": "Zeitraum des Budgets", value: zeitraum ?? "", onChange: (e) => {
                            const zr = (e.target.value || null);
                            setZeitraum(zr);
                            setMeldung(null);
                            void speichere(eingabe, zr);
                        }, children: [_jsx("option", { value: "woche", children: "pro Woche" }), _jsx("option", { value: "monat", children: "pro Monat" }), _jsx("option", { value: "", children: "insgesamt" })] })] })] }));
}
