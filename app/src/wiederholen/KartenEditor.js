import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Markdown } from "../markdown/Markdown";
// CodeMirror is large and most rounds never open it, as with the notes.
const SeitenEditor = lazy(() => import("../notizen/SeitenEditor"));
/** A card has no links to other pages, the editor only asks. */
const KEINE_ZIELE = () => [];
/** One text with a live preview of its formulas; the editor of the notes, so they feel the same everywhere. */
function Feld({ feld, karte, wert, onWert, onSpeichern, }) {
    const griff = useRef(null);
    return (_jsxs("div", { className: "karte-feld", children: [_jsx("span", { className: "etikett", children: feld.titel }), _jsx("div", { className: "karte-feld-editor", children: _jsx(Suspense, { fallback: _jsx("p", { className: "klein gedaempft", children: "Editor wird geladen \u2026" }), children: _jsx(SeitenEditor, { anfang: feld.wert, eigeneId: karte, bereich: feld.titel, ziele: KEINE_ZIELE, onAendern: onWert, onSpeichern: onSpeichern, onScroll: () => { }, griff: griff }) }) }), wert.includes("$") && (_jsx("div", { className: "karte-feld-vorschau", "aria-label": `Vorschau: ${feld.titel}`, children: _jsx(Markdown, { text: wert }) }))] }));
}
/** What the core offers for a card: its fields, each with a preview. Strg+S saves, Esc leaves. */
export function KartenEditor({ api, karte, onGespeichert, onSchliessen }) {
    const [entwurf, setEntwurf] = useState(null);
    const [werte, setWerte] = useState({});
    const [fehler, setFehler] = useState(null);
    const [nachfrage, setNachfrage] = useState(false);
    const speichert = useRef(false);
    useEffect(() => {
        let aktiv = true;
        api.entwurf(karte).then((e) => {
            if (!aktiv)
                return;
            setEntwurf(e);
            setWerte(Object.fromEntries(e.felder.map((f) => [f.name, f.wert])));
        }, (e) => aktiv && setFehler(String(e)));
        return () => {
            aktiv = false;
        };
    }, [api, karte]);
    const veraendert = !!entwurf && entwurf.felder.some((f) => werte[f.name] !== f.wert);
    async function speichere() {
        if (!entwurf || speichert.current)
            return;
        if (!veraendert) {
            onSchliessen();
            return;
        }
        speichert.current = true;
        try {
            const g = await api.speichern(karte, entwurf.stand, werte);
            onGespeichert({ ...g, vorher: Object.fromEntries(entwurf.felder.map((f) => [f.name, f.wert])) });
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            speichert.current = false;
        }
    }
    // The handlers are registered once; they read the latest state through this ref.
    const aktion = useRef({ speichere, veraendert, nachfrage });
    aktion.current = { speichere, veraendert, nachfrage };
    useEffect(() => {
        function onKey(e) {
            if (e.defaultPrevented)
                return;
            if (e.key === "s" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void aktion.current.speichere();
            }
            else if (e.key === "Escape") {
                e.preventDefault();
                // No dialog, but typed text does not vanish on a single key either.
                if (aktion.current.veraendert && !aktion.current.nachfrage)
                    setNachfrage(true);
                else
                    onSchliessen();
            }
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onSchliessen]);
    return (_jsxs("div", { className: "karte-editor", "data-testid": "karten-editor", children: [!entwurf && !fehler && _jsx("p", { className: "gedaempft klein", children: "Die Karte wird gelesen \u2026" }), entwurf?.gesperrt && _jsx("p", { className: "gedaempft", "data-testid": "karte-gesperrt", children: entwurf.gesperrt }), entwurf?.felder.map((f) => (_jsx(Feld, { feld: f, karte: karte, wert: werte[f.name] ?? "", onWert: (text) => {
                    setNachfrage(false);
                    setWerte((w) => ({ ...w, [f.name]: text }));
                }, onSpeichern: () => void speichere() }, f.name))), fehler && _jsx("p", { className: "fehler klein", children: fehler }), nachfrage && (_jsxs("p", { className: "klein", role: "status", children: ["Nicht gespeichert. Noch einmal ", _jsx("kbd", { children: "Esc" }), " verwirft die \u00C4nderung."] })), _jsxs("div", { className: "wiederholen-knoepfe wiederholen-haftend", children: [entwurf && entwurf.felder.length > 0 && (_jsxs("button", { className: "primaer", disabled: !veraendert, onClick: () => void speichere(), children: ["Speichern ", _jsx("kbd", { children: "Strg+S" })] })), _jsxs("button", { onClick: onSchliessen, children: [entwurf && entwurf.felder.length > 0 ? "Abbrechen" : "Zurück", " ", _jsx("kbd", { children: "Esc" })] })] })] }));
}
