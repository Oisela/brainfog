import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { SymbolBild } from "../design/SymbolBild";
import { hashFuer } from "../einstellungen/seiten";
import { fehltModell, sprachAufnahme } from "./aufnahme";
import { fuegeInFeldEin } from "./einfuegen";
import { Meldung } from "./meldung";
import { MikrofonPegel } from "./MikrofonPegel";
import "./sprache.css";
/** Alt+D like Alt+T for the tutor: Strg+D and friends belong to the system or the fields. */
export function istDiktatTaste(e) {
    return e.altKey && !e.ctrlKey && !e.metaKey && !e.repeat && e.key.toLowerCase() === "d";
}
export function useAufnahme(aufnahme) {
    return useSyncExternalStore(aufnahme.abonniere, aufnahme.zustand, aufnahme.zustand);
}
/** "0:07", counted from when the phase began. */
export function useLaufzeit(laeuft) {
    const [sekunden, setSekunden] = useState(0);
    useEffect(() => {
        if (!laeuft)
            return;
        setSekunden(0);
        const uhr = setInterval(() => setSekunden((s) => s + 1), 1000);
        return () => clearInterval(uhr);
    }, [laeuft]);
    return `${Math.floor(sekunden / 60)}:${String(sekunden % 60).padStart(2, "0")}`;
}
export function schreibtText(stand) {
    if (!stand || stand.gesamt < 2)
        return "Wird aufgeschrieben …";
    return `Wird aufgeschrieben … Teil ${stand.fertig + 1} von ${stand.gesamt}`;
}
/** The one sentence of a failure; a missing model comes with the way to fetch it. */
export function SpracheFehler({ text, onSchliessen }) {
    return (_jsxs("span", { className: "klein fehler", role: "alert", "data-testid": "sprache-fehler", children: [text, " ", fehltModell(text) && (_jsx("a", { className: "verweis", href: hashFuer("sprache"), children: "Zu den Einstellungen" })), onSchliessen && (_jsx("button", { type: "button", className: "verweis", onMouseDown: (e) => e.preventDefault(), onClick: onSchliessen, children: "Schlie\u00DFen" }))] }));
}
/**
 * The microphone next to a text field, one component everywhere: a click or Alt+D starts and ends,
 * Esc throws the recording away. Leaving the view ends it too (docs/LEHRMOTOR-SPEZ.md §6.3), so the
 * microphone never stays on behind the learner's back.
 */
export function DiktatKnopf({ onText, ziel, deaktiviert = false, aufnahme = sprachAufnahme }) {
    const id = useId();
    const z = useAufnahme(aufnahme);
    const meins = z.besitzer === id;
    const hoert = meins && z.phase === "hoert";
    const schreibt = meins && z.phase === "schreibt";
    const fremd = z.phase !== "ruhe" && !meins;
    const fehler = z.fehler?.besitzer === id ? z.fehler.text : null;
    const hinweis = z.hinweis?.besitzer === id ? z.hinweis.text : null;
    const laufzeit = useLaufzeit(hoert);
    const onTextRef = useRef(onText);
    onTextRef.current = onText;
    const zielRef = useRef(ziel);
    zielRef.current = ziel;
    const gesperrt = useRef(deaktiviert);
    gesperrt.current = deaktiviert;
    const umschalten = () => void aufnahme.umschalte(id, (t) => onTextRef.current(t));
    // In the capture phase: fields and lists around stop the bubbling of their keys.
    useEffect(() => {
        function onKey(e) {
            const z = aufnahme.zustand();
            const meins = z.besitzer === id;
            const hoert = meins && z.phase === "hoert";
            const schreibt = meins && z.phase === "schreibt";
            if (e.key === "Escape" && hoert) {
                e.preventDefault();
                e.stopPropagation();
                aufnahme.breche(id);
            }
            else if (e.key === "Enter" && !e.altKey && (hoert || schreibt)) {
                e.preventDefault();
                e.stopPropagation();
                if (hoert && !e.repeat) {
                    umschalten();
                }
            }
            else if (istDiktatTaste(e)) {
                const f = zielRef.current();
                const imFeld = !gesperrt.current && !!f && f.contains(document.activeElement);
                if (hoert || imFeld) {
                    e.preventDefault();
                    umschalten();
                }
            }
        }
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
    }, [aufnahme, id]);
    useEffect(() => () => aufnahme.breche(id), [aufnahme, id]);
    const name = hoert ? "Diktat beenden (Alt+D)" : "Diktieren (Alt+D)";
    return (_jsxs("span", { className: "diktat", "data-testid": "diktat", children: [_jsx("button", { type: "button", className: "diktat-knopf", "data-phase": hoert ? "hoert" : schreibt ? "schreibt" : "ruhe", "data-testid": "diktat-knopf", "aria-label": name, "aria-pressed": hoert, title: name, disabled: deaktiviert || fremd || schreibt, 
                // The field keeps the focus: some close on blur, and the cursor marks the place.
                onMouseDown: (e) => e.preventDefault(), onClick: umschalten, children: _jsx(SymbolBild, { name: "mikrofon", groesse: 16 }) }), _jsxs(Meldung, { children: [hoert && _jsx(MikrofonPegel, {}), hoert && (_jsx("span", { className: "klein gedaempft", role: "status", children: z.teil ? (_jsxs(_Fragment, { children: [_jsx("span", { className: "diktat-vorschau", "data-testid": "diktat-vorschau", children: z.teil }), " ", _jsx("kbd", { children: "Enter" }), " beendet, ", _jsx("kbd", { children: "Esc" }), " verwirft."] })) : (_jsxs(_Fragment, { children: ["Ich h\u00F6re zu ", laufzeit, ". ", _jsx("kbd", { children: "Enter" }), " beendet, ", _jsx("kbd", { children: "Esc" }), " verwirft."] })) })), schreibt && (_jsx("span", { className: "klein gedaempft", role: "status", children: schreibtText(z.stand) })), hinweis && (_jsx("span", { className: "klein gedaempft", role: "status", "data-testid": "sprache-hinweis", children: hinweis })), fehler && _jsx(SpracheFehler, { text: fehler, onSchliessen: () => aufnahme.vergissFehler() })] })] }));
}
/** [`DiktatKnopf`] for a plain field: the words land at its cursor and stay editable. */
export function FeldDiktat({ feld, wert, onWert, deaktiviert, aufnahme, onFertig }) {
    // Read when the words arrive, seconds after the recording began.
    const stand = useRef({ wert, onWert, onFertig });
    stand.current = { wert, onWert, onFertig };
    return (_jsx(DiktatKnopf, { ziel: () => feld.current, deaktiviert: deaktiviert, aufnahme: aufnahme, onText: (text) => {
            const fertig = stand.current.onFertig;
            if (!fertig)
                return fuegeInFeldEin(feld, stand.current.wert, stand.current.onWert, text);
            // Rendered first, so what sends reads the field with the words in it.
            flushSync(() => fuegeInFeldEin(feld, stand.current.wert, stand.current.onWert, text));
            fertig();
        } }));
}
