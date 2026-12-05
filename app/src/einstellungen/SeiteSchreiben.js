import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { schreibenEigeneWoerter, schreibenEigenesWort } from "../schreiben/api";
import { hinweisStufe, jaTaste, merkeHinweisStufe, merkeJaTaste, merkeNeinTaste, merkeSchweizerSs, merkeSprungTaste, merkeWoerterKi, neinTaste, schweizerSs, sprungTaste, woerterKi, tasteErlaubt, } from "../schreiben/reparatur";
import { merkeStartStufe, startStufe, STUFEN } from "../schreiben/stufe";
import { Schalter } from "../design/Schalter";
import { GespeichertMarke, useGespeichert } from "./gespeichert";
const HINWEISE = [
    { id: "aus", titel: "nur Farbe" },
    { id: "grob", titel: "grob" },
    { id: "genau", titel: "genau" },
    { id: "frage", titel: "Frage" },
];
const SCHREIBUNGEN = [
    { id: "ss-nein", titel: "ß" },
    { id: "ss-ja", titel: "ss" },
];
/** The key as the jump key: what it types („§“), else its name („F2“). */
export function tasteAus(e) {
    return { code: e.code, label: e.key.length === 1 ? e.key : e.code };
}
/** Einstellungen › Schreiben (0.8.30, feature 8): all per device, stored at once. */
export function SeiteSchreiben() {
    const { melde } = useGespeichert();
    const [hinweis, setHinweis] = useState(hinweisStufe);
    const [stufe, setStufe] = useState(startStufe);
    const [ss, setSs] = useState(schweizerSs);
    const [ki, setKi] = useState(woerterKi);
    const [eigene, setEigene] = useState([]);
    useEffect(() => {
        let weg = false;
        schreibenEigeneWoerter()
            .then((w) => !weg && setEigene(w))
            .catch(() => { });
        return () => {
            weg = true;
        };
    }, []);
    return (_jsxs("section", { id: "e-schreiben", "aria-labelledby": "h-schreiben", children: [_jsx("h2", { id: "h-schreiben", children: "Schreib-Coach" }), _jsx(TasteReihe, { zeile: "sprungtaste", name: "Taste zum Springen", hilfe: "Springt zur n\u00E4chsten Marke.", lies: sprungTaste, merke: merkeSprungTaste }), _jsx(Reihe, { zeile: "hinweis", name: "Hinweis beim Sprung", hilfe: "Die L\u00F6sung kommt immer erst beim zweiten Mal.", children: _jsx(Wahl, { name: "Hinweis beim Sprung", wahl: HINWEISE, an: hinweis, onWahl: (h) => {
                        setHinweis(h);
                        merkeHinweisStufe(h);
                        melde("hinweis");
                    } }) }), _jsx(Reihe, { zeile: "stufe", name: "Coach beim \u00D6ffnen", hilfe: "Mit welcher Stufe ein Text startet.", children: _jsx(Wahl, { name: "Coach beim \u00D6ffnen", wahl: STUFEN, an: stufe, onWahl: (s) => {
                        setStufe(s);
                        merkeStartStufe(s);
                        melde("stufe");
                    } }) }), _jsx(Reihe, { zeile: "ss", name: "\u00DF oder ss", hilfe: "Ob \u201EStra\u00DFe\u201C oder \u201EStrasse\u201C richtig ist.", children: _jsx(Wahl, { name: "\u00DF oder ss", wahl: SCHREIBUNGEN, an: ss ? "ss-ja" : "ss-nein", onWahl: (w) => {
                        const an = w === "ss-ja";
                        setSs(an);
                        merkeSchweizerSs(an);
                        melde("ss");
                    } }) }), _jsx(Reihe, { zeile: "woerter-ki", name: "Unbekannte W\u00F6rter an die KI", hilfe: "Die KI sagt, ob ein unbekanntes Wort stimmt. Das kostet wenig.", children: _jsx(Schalter, { an: ki, onWechsel: (an) => {
                        setKi(an);
                        merkeWoerterKi(an);
                        melde("woerter-ki");
                    }, children: ki ? "An" : "Aus" }) }), _jsx(TasteReihe, { zeile: "jataste", name: "Ja-Taste beim Verschieben", hilfe: "Der ganze Satz wandert.", lies: jaTaste, merke: merkeJaTaste }), _jsx(TasteReihe, { zeile: "neintaste", name: "Nein-Taste beim Verschieben", hilfe: "Alles bleibt, wie es ist.", lies: neinTaste, merke: merkeNeinTaste }), _jsx(Reihe, { zeile: "eigene", name: "Eigene W\u00F6rter", hilfe: "W\u00F6rter, die f\u00FCr dich stimmen. Sie gelten auf jedem Ger\u00E4t. An der roten Marke: Strg+Enter.", children: _jsx("span", { className: "gedaempft", "data-testid": "eigene-wort-zahl", children: eigene.length === 0 ? "keine" : eigene.length }) }), eigene.length > 0 && (_jsx("ul", { className: "eigene-woerter", "data-testid": "eigene-woerter", children: eigene.map((w) => (_jsxs("li", { children: [_jsx("span", { children: w }), _jsx("button", { type: "button", "aria-label": `${w} entfernen`, onClick: () => {
                                setEigene((l) => l.filter((x) => x !== w));
                                void schreibenEigenesWort(w, false).catch(() => setEigene((l) => [...l, w].sort()));
                                melde("eigene");
                            }, children: "Entfernen" })] }, w))) }))] }));
}
/** A key setting: the next key press is the new key, only here (no shortcut of the app may fire). */
function TasteReihe({ zeile, name, hilfe, lies, merke, }) {
    const { melde } = useGespeichert();
    const [taste, setTaste] = useState(lies);
    const [wartet, setWartet] = useState(false);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        if (!wartet)
            return;
        function fang(e) {
            e.preventDefault();
            e.stopPropagation();
            if (e.code === "Escape") {
                setWartet(false);
                return;
            }
            if (!tasteErlaubt(e.code, e.key) || e.ctrlKey || e.metaKey || e.altKey) {
                setFehler("Diese Taste tippt oder bewegt den Cursor. Nimm eine andere.");
                return;
            }
            const neu = tasteAus(e);
            merke(neu);
            setTaste(neu);
            setWartet(false);
            setFehler(null);
            melde(zeile);
        }
        window.addEventListener("keydown", fang, true);
        return () => window.removeEventListener("keydown", fang, true);
    }, [wartet, melde, merke, zeile]);
    return (_jsxs(_Fragment, { children: [_jsxs(Reihe, { zeile: zeile, name: name, hilfe: hilfe, children: [wartet ? (_jsx("span", { className: "gedaempft", role: "status", "data-testid": `${zeile}-wartet`, children: "Dr\u00FCck die neue Taste (Esc bricht ab)" })) : (_jsx("kbd", { "data-testid": zeile, children: taste.label })), _jsx("button", { type: "button", onClick: () => {
                            setFehler(null);
                            setWartet((w) => !w);
                        }, children: wartet ? "Abbrechen" : "Ändern" })] }), fehler && (_jsx("p", { className: "klein gedaempft", role: "alert", children: fehler }))] }));
}
function Reihe({ zeile, name, hilfe, children }) {
    return (_jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: name }), _jsx("span", { className: "einstellung-beschreibung", children: hilfe })] }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx(GespeichertMarke, { zeile: zeile }), children] })] }));
}
function Wahl({ name, wahl, an, onWahl, }) {
    return (_jsx("span", { className: "auswahl", role: "group", "aria-label": name, children: wahl.map((w) => (_jsx("button", { type: "button", "aria-pressed": an === w.id, onClick: () => onWahl(w.id), children: w.titel }, w.id))) }));
}
