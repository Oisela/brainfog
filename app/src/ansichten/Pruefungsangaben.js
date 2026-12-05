import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { hilfsmittelSetzen, pruefungsdatumSetzen, prueferSetzen, termineSetzen, } from "../api";
import { formSetzen, taschenrechnerSetzen } from "../cortex/fachApi";
import { Bearbeitfeld } from "./Bearbeiten";
import { datumText } from "./faecher-darstellung";
import { HILFSMITTEL_MODI, hilfsmittelText } from "./pruefungen-darstellung";
/** Under the title of a subject; a subject without an exam shows nothing here. */
export function AngabenZeile({ angaben }) {
    if (!angaben)
        return null;
    const erlaubt = hilfsmittelText(angaben.hilfsmittel);
    const termine = angaben.termine.map((t) => [datumText(t.datum), t.text].filter(Boolean).join(", ")).join(" · ");
    return (_jsxs("dl", { className: "fach-angaben klein", children: [angaben.prof && (_jsxs("div", { children: [_jsx("dt", { children: "Erster Pr\u00FCfer" }), _jsx("dd", { children: angaben.prof })] })), erlaubt && (_jsxs("div", { children: [_jsx("dt", { children: "Erlaubt" }), _jsx("dd", { children: erlaubt })] })), termine && (_jsxs("div", { children: [_jsx("dt", { children: "Weitere Termine" }), _jsx("dd", { children: termine })] }))] }));
}
/**
 * The exam details of a subject in edit mode: folded while empty, because a subject outside
 * university has no use for them.
 */
export function Pruefungsangaben({ fach, onGeaendert, immerOffen = false, }) {
    const a = fach.angaben;
    const [offen] = useState(immerOffen || Boolean(fach.datum || a));
    const form = a?.form ?? {};
    const [fehler, setFehler] = useState(null);
    const termine = a?.termine ?? [];
    const h = a?.hilfsmittel ?? null;
    async function setzeTermine(neu) {
        await termineSetzen(fach.id, neu);
        onGeaendert();
    }
    /** Calculator and form log their change in the core like every exam detail. */
    async function setze(tu) {
        try {
            await tu();
            setFehler(null);
            onGeaendert();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const setzeForm = (teil) => setze(() => formSetzen(fach.id, { ...form, ...teil }));
    /** A typo like "neunzig" must not silently clear the number, so it stops the save. */
    const zahl = (t) => {
        if (!t.trim())
            return null;
        const n = Number.parseInt(t, 10);
        if (Number.isNaN(n))
            throw new Error("Bitte eine Zahl.");
        return n;
    };
    const tr = a?.taschenrechner ?? null;
    async function setzeModus(modus) {
        try {
            await hilfsmittelSetzen(fach.id, modus || null, h?.text ?? null);
            setFehler(null);
            onGeaendert();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    return (_jsxs("details", { className: "pruefungsangaben", open: offen, children: [_jsx("summary", { children: "Pr\u00FCfungsangaben" }), _jsxs("div", { className: "pruefungsangaben-felder", children: [_jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Pr\u00FCfungstermin" }), _jsx(Bearbeitfeld, { name: "Pr\u00FCfungstermin", art: "date", wert: fach.datum ?? "", onSpeichern: async (d) => {
                                    await pruefungsdatumSetzen(fach.id, d);
                                    onGeaendert();
                                } })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Erster Pr\u00FCfer" }), _jsx(Bearbeitfeld, { name: "Erster Pr\u00FCfer", wert: a?.prof ?? "", onSpeichern: async (name) => {
                                    await prueferSetzen(fach.id, name);
                                    onGeaendert();
                                } })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Was du benutzen darfst" }), _jsxs("select", { "aria-label": "Art der Hilfsmittel", value: h?.modus ?? "", onChange: (e) => void setzeModus(e.target.value), children: [_jsx("option", { value: "", children: "Nicht angegeben" }), HILFSMITTEL_MODI.map((m) => (_jsx("option", { value: m.modus, children: m.text }, m.modus)))] })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Genauer" }), _jsx(Bearbeitfeld, { name: "Hilfsmittel genauer", wert: h?.text ?? "", platzhalter: "z. B. A4 handschriftlich, Taschenrechner", onSpeichern: async (text) => {
                                    await hilfsmittelSetzen(fach.id, h?.modus ?? null, text || null);
                                    onGeaendert();
                                } })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Taschenrechner" }), _jsxs("select", { "aria-label": "Taschenrechner", value: tr === null ? "" : tr ? "ja" : "nein", onChange: (e) => void setze(() => taschenrechnerSetzen(fach.id, e.target.value ? e.target.value === "ja" : null)), children: [_jsx("option", { value: "", children: "Nicht angegeben" }), _jsx("option", { value: "ja", children: "erlaubt" }), _jsx("option", { value: "nein", children: "nicht erlaubt" })] })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Form" }), _jsxs("select", { "aria-label": "Form der Pr\u00FCfung", value: form.art ?? "", onChange: (e) => void setzeForm({ art: e.target.value || null }), children: [_jsx("option", { value: "", children: "Nicht angegeben" }), _jsx("option", { value: "schriftlich", children: "schriftlich" }), _jsx("option", { value: "muendlich", children: "m\u00FCndlich" })] })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Minuten" }), _jsx(Bearbeitfeld, { name: "Dauer in Minuten", wert: form.dauer?.toString() ?? "", onSpeichern: (t) => setze(() => formSetzen(fach.id, { ...form, dauer: zahl(t) })) })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Punkte" }), _jsx(Bearbeitfeld, { name: "Punkte", wert: form.punkte?.toString() ?? "", onSpeichern: (t) => setze(() => formSetzen(fach.id, { ...form, punkte: zahl(t) })) })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Aufgaben" }), _jsx(Bearbeitfeld, { name: "Form genauer", wert: form.text ?? "", platzhalter: "z. B. f\u00FCnf Rechenaufgaben", onSpeichern: (t) => setzeForm({ text: t || null }) })] })] }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), _jsxs("div", { className: "termine", children: [_jsx("span", { className: "etikett", children: "Weitere Termine" }), _jsx("ul", { className: "liste-schlicht", children: termine.map((t, i) => (_jsxs("li", { children: [_jsx(Bearbeitfeld, { name: `Termin ${datumText(t.datum)}`, art: "date", wert: t.datum, onSpeichern: (d) => setzeTermine(d ? termine.map((x, k) => (k === i ? { ...x, datum: d } : x)) : termine.filter((_, k) => k !== i)) }), _jsx(Bearbeitfeld, { name: `Notiz zu ${datumText(t.datum)}`, wert: t.text ?? "", platzhalter: "z. B. 2. Antritt", onSpeichern: (text) => setzeTermine(termine.map((x, k) => (k === i ? { ...x, text: text || null } : x))) }), _jsx("button", { "aria-label": `Termin ${datumText(t.datum)} entfernen`, onClick: () => void setzeTermine(termine.filter((_, k) => k !== i)).catch((e) => setFehler(String(e))), children: "Entfernen" })] }, `${t.datum}-${i}`))) }), _jsx(Bearbeitfeld, { name: "Neuer Termin", art: "date", wert: "", onSpeichern: (d) => (d ? setzeTermine([...termine, { datum: d, text: null }]) : Promise.resolve()) }, termine.length)] })] }));
}
