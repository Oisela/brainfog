import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { themaAnlegen } from "../api";
/** Tab key of the group without a chapter. */
const OHNE = "ohne";
const NEU = "neu";
/** The chapter choice of a topic: existing chapters, a new one, none. */
export function KapitelOptionen({ kapitel }) {
    return (_jsxs(_Fragment, { children: [kapitel.map((k) => (_jsx("option", { value: k.schluessel, children: k.titel }, k.schluessel))), !kapitel.some((k) => k.schluessel === OHNE) && _jsx("option", { value: OHNE, children: "Ohne Kapitel" }), _jsx("option", { value: NEU, children: "Neues Kapitel" })] }));
}
/** A chapter choice as the core takes it. */
export function kapitelWahl(wert, name = "") {
    if (wert === NEU)
        return { kapitel: null, neu: name };
    return { kapitel: wert === OHNE ? null : Number(wert) };
}
/** Creates a topic at the end of a chapter; its content comes later, over the MCP. */
export function ThemaNeu({ fachId, kapitel, vorgabe, onAngelegt, }) {
    const [titel, setTitel] = useState("");
    const [wahl, setWahl] = useState(null);
    const [neuerName, setNeuerName] = useState("");
    const [meldung, setMeldung] = useState(null);
    const [legtAn, setLegtAn] = useState(false);
    const ziel = wahl ?? (vorgabe || (kapitel[0]?.schluessel ?? OHNE));
    async function anlegen(e) {
        e.preventDefault();
        if (legtAn)
            return;
        setLegtAn(true);
        try {
            const t = await themaAnlegen(fachId, titel, kapitelWahl(ziel, neuerName));
            setMeldung({ fehler: false, text: `„${titel.trim()}“ ist angelegt.` });
            setTitel("");
            setNeuerName("");
            setWahl(null);
            onAngelegt(t.kapitel);
        }
        catch (fehler) {
            setMeldung({ fehler: true, text: String(fehler) });
        }
        finally {
            setLegtAn(false);
        }
    }
    return (_jsxs("form", { className: "thema-neu", "aria-label": "Neues Thema", onSubmit: (e) => void anlegen(e), children: [_jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Neues Thema" }), _jsx("input", { value: titel, "aria-label": "Titel des neuen Themas", onChange: (e) => setTitel(e.target.value) })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Kapitel" }), _jsx("select", { "aria-label": "Kapitel des neuen Themas", value: ziel, onChange: (e) => setWahl(e.target.value), children: _jsx(KapitelOptionen, { kapitel: kapitel }) })] }), ziel === NEU && (_jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Name des Kapitels" }), _jsx("input", { value: neuerName, onChange: (e) => setNeuerName(e.target.value) })] })), _jsx("button", { type: "submit", disabled: legtAn || !titel.trim(), children: "Thema anlegen" }), meldung && (_jsx("p", { className: meldung.fehler ? "klein fehler" : "klein erfolg", role: meldung.fehler ? "alert" : "status", children: meldung.text }))] }));
}
