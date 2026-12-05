import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { Schalter } from "../design/Schalter";
import { fehlerText } from "../einstellungen/meldungen";
import { nachrichtenAnSetzen, nachrichtenQuelleEntfernen, nachrichtenQuelleHinzufuegen, nachrichtenStand, nachrichtenThemaSetzen, } from "./befehle";
import { ThemenChips } from "./Nachrichten";
import "./nachrichten.css";
/** On and off, topics and sources. The sources show while off too: the yes says what it opens. */
export function NachrichtenEinstellung() {
    const [stand, setStand] = useState(null);
    const [name, setName] = useState("");
    const [adresse, setAdresse] = useState("");
    const [thema, setThema] = useState("");
    const [meldung, setMeldung] = useState(null);
    useEffect(() => {
        let aktiv = true;
        nachrichtenStand().then((s) => aktiv && setStand(s), (e) => aktiv && setMeldung(fehlerText(e)));
        return () => {
            aktiv = false;
        };
    }, []);
    async function aendere(schritt) {
        setMeldung(null);
        try {
            setStand(await schritt);
            return true;
        }
        catch (e) {
            setMeldung(fehlerText(e));
            return false;
        }
    }
    async function fuegeHinzu(e) {
        e.preventDefault();
        if (await aendere(nachrichtenQuelleHinzufuegen(name, adresse, thema))) {
            setName("");
            setAdresse("");
            setThema("");
        }
    }
    return (_jsxs("div", { className: "nachrichten-einstellung", "data-testid": "nachrichten-einstellung", children: [_jsx("div", { className: "einstellung", children: _jsx("div", { className: "einstellung-text", children: _jsx(Schalter, { an: stand?.an ?? false, disabled: !stand, onWechsel: (an) => void aendere(nachrichtenAnSetzen(an)), children: "Nachrichten auf \u201EHeute\u201C" }) }) }), stand && stand.themen.length > 0 && (_jsx(ThemenChips, { themen: stand.themen, onWechsel: (t, an) => void aendere(nachrichtenThemaSetzen(t, an)) })), _jsx("ul", { className: "nachrichten-quellen", "aria-label": "Quellen", children: stand?.quellen.map((q) => (_jsxs("li", { children: [_jsxs("span", { className: "nachrichten-quelle-text", children: [_jsx("span", { className: "einstellung-name", children: q.name }), _jsxs("span", { className: "klein gedaempft", children: [q.thema, " \u00B7 ", q.adresse] }), stand.an && q.hakt && _jsx("span", { className: "klein gedaempft", children: "Zuletzt kam von hier kein Feed an." })] }), _jsx("button", { type: "button", onClick: () => void aendere(nachrichtenQuelleEntfernen(q.adresse)), children: "Entfernen" })] }, q.adresse))) }), _jsxs("form", { className: "nachrichten-neu", onSubmit: (e) => void fuegeHinzu(e), "data-testid": "nachrichten-neu", children: [_jsx("input", { "aria-label": "Name der Quelle", autoComplete: "off", placeholder: "Name", value: name, onChange: (e) => setName(e.target.value) }), _jsx("input", { "aria-label": "Adresse des Feeds", autoComplete: "off", spellCheck: false, placeholder: "https://\u2026", value: adresse, onChange: (e) => setAdresse(e.target.value) }), _jsx("input", { "aria-label": "Thema", autoComplete: "off", placeholder: "Thema", list: "nachrichten-themenliste", value: thema, onChange: (e) => setThema(e.target.value) }), _jsx("datalist", { id: "nachrichten-themenliste", children: stand?.themen.map((t) => _jsx("option", { value: t.name }, t.name)) }), _jsx("button", { type: "submit", disabled: !stand || !name.trim() || !adresse.trim() || !thema.trim(), children: "Hinzuf\u00FCgen" })] }), _jsx("p", { className: "klein gedaempft", "aria-live": "polite", children: meldung ?? "" })] }));
}
