import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { behaltensratenLesen, behaltensratenSetzen, grenzeJeTagLesen, grenzeTagSetzen, } from "./befehle";
import { rateAusEingabe, rateText, STUFEN, tagAusEingabe, WOCHENTAGE } from "./darstellung";
/** The target retention of the three importances, saved together. */
export function StufenZahlen() {
    const [eingabe, setEingabe] = useState(null);
    const [meldung, setMeldung] = useState(null);
    useEffect(() => {
        let aktiv = true;
        behaltensratenLesen().then((r) => aktiv && setEingabe({ muss: rateText(r.muss), behalten: rateText(r.behalten), nicht_vergessen: rateText(r.nicht_vergessen) }), (e) => aktiv && setMeldung({ text: String(e), fehler: true }));
        return () => {
            aktiv = false;
        };
    }, []);
    async function speichere(e) {
        e.preventDefault();
        if (!eingabe)
            return;
        const raten = {};
        for (const s of STUFEN) {
            const g = rateAusEingabe(eingabe[s.wert]);
            if ("fehler" in g) {
                setMeldung({ text: `${s.name}: ${g.fehler}`, fehler: true });
                return;
            }
            raten[s.wert] = g.rate;
        }
        try {
            await behaltensratenSetzen(raten);
            setMeldung({ text: "Gespeichert.", fehler: false });
        }
        catch (err) {
            setMeldung({ text: String(err), fehler: true });
        }
    }
    return (_jsxs("form", { onSubmit: (e) => void speichere(e), "data-testid": "stufen-zahlen", children: [STUFEN.map((s) => (_jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx("label", { className: "einstellung-name", htmlFor: `rate-${s.wert}`, children: s.name }) }), _jsx("div", { className: "einstellung-wert", children: _jsx("input", { id: `rate-${s.wert}`, inputMode: "decimal", autoComplete: "off", size: 5, value: eingabe?.[s.wert] ?? "", disabled: !eingabe, onChange: (e) => {
                                setEingabe((alt) => alt && { ...alt, [s.wert]: e.target.value });
                                setMeldung(null);
                            } }) })] }, s.wert))), _jsxs("div", { className: "zeile-knoepfe", children: [_jsx("button", { type: "submit", disabled: !eingabe, children: "Speichern" }), _jsx("span", { className: meldung?.fehler ? "klein fehler" : "klein gedaempft", "aria-live": "polite", children: meldung?.text })] })] }));
}
/** One limit per weekday, saved on leaving a field; empty means the daily limit. */
export function LernzeitJeTag() {
    const [eingabe, setEingabe] = useState(null);
    const [gespeichert, setGespeichert] = useState([]);
    const [meldung, setMeldung] = useState(null);
    useEffect(() => {
        let aktiv = true;
        grenzeJeTagLesen().then((t) => {
            if (!aktiv)
                return;
            setGespeichert(t);
            setEingabe(t.map((m) => (m === null ? "" : String(m))));
        }, (e) => aktiv && setMeldung({ text: String(e), fehler: true }));
        return () => {
            aktiv = false;
        };
    }, []);
    async function speichere(tag, text) {
        const g = tagAusEingabe(text);
        if ("fehler" in g) {
            setMeldung({ text: `${WOCHENTAGE[tag]}: ${g.fehler}`, fehler: true });
            return;
        }
        if (g.minuten === gespeichert[tag])
            return;
        try {
            await grenzeTagSetzen(tag, g.minuten);
            setGespeichert((alt) => alt.map((m, i) => (i === tag ? g.minuten : m)));
            setMeldung({ text: `${WOCHENTAGE[tag]} gespeichert.`, fehler: false });
        }
        catch (err) {
            setMeldung({ text: String(err), fehler: true });
        }
    }
    return (_jsxs("div", { className: "stapel", "data-testid": "lernzeit-je-tag", children: [_jsx(Hilfe, { name: "Lernzeit je Wochentag", text: "Minuten f\u00FCr diesen Wochentag, f\u00FCr alle Ger\u00E4te. Leer: es gilt die Tagesobergrenze. 0: ein freier Tag.", children: _jsx("span", { className: "einstellung-name", children: "Lernzeit je Wochentag" }) }), _jsx("div", { className: "cortex-wochentage", children: WOCHENTAGE.map((name, i) => (_jsxs("label", { children: [_jsx("span", { className: "klein", children: name }), _jsxs("span", { className: "minuten-feld", children: [_jsx("input", { inputMode: "numeric", autoComplete: "off", placeholder: "\u2013", "aria-label": `Lernzeit am ${name} in Minuten`, value: eingabe?.[i] ?? "", disabled: !eingabe, onChange: (e) => {
                                        const wert = e.target.value;
                                        setEingabe((alt) => alt && alt.map((x, k) => (k === i ? wert : x)));
                                        setMeldung(null);
                                    }, onBlur: (e) => void speichere(i, e.target.value) }), _jsx("span", { className: "gedaempft", children: "min" })] })] }, name))) }), _jsx("p", { className: meldung?.fehler ? "klein fehler" : "klein gedaempft", "aria-live": "polite", children: meldung?.text })] }));
}
