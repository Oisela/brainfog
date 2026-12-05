import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { sprachAufnahme } from "./aufnahme";
import { schreibtText, SpracheFehler, useAufnahme, useLaufzeit } from "./DiktatKnopf";
import { GEDANKE, gedanken as standardGedanken } from "./gedanke";
import "./sprache.css";
/** How long "Gesammelt" stays: long enough to click, short enough not to stay in the way. */
const MELDUNG_MS = 8000;
export function istGedankeTaste(e) {
    return e.altKey && !e.ctrlKey && !e.metaKey && !e.repeat && e.key.toLowerCase() === "g";
}
/**
 * Alt+G from anywhere in the app: talk, and the words land under "Gedanken" in the notes. A thin
 * bar instead of a dialog, because nothing is to decide and the view underneath keeps working.
 */
export function GedankeLeiste({ onOeffne, gedanken = standardGedanken, aufnahme = sprachAufnahme }) {
    const a = useAufnahme(aufnahme);
    const g = useSyncExternalStore(gedanken.abonniere, gedanken.zustand, gedanken.zustand);
    const meins = a.besitzer === GEDANKE;
    const hoert = meins && a.phase === "hoert";
    const schreibt = meins && a.phase === "schreibt";
    const fehler = a.fehler?.besitzer === GEDANKE ? a.fehler.text : null;
    const hinweis = a.hinweis?.besitzer === GEDANKE ? a.hinweis.text : null;
    const laufzeit = useLaufzeit(hoert);
    const gRef = useRef(gedanken);
    gRef.current = gedanken;
    const aRef = useRef(aufnahme);
    aRef.current = aufnahme;
    useEffect(() => {
        function onKey(e) {
            const laeuft = aRef.current.zustand().besitzer === GEDANKE && aRef.current.zustand().phase === "hoert";
            if (e.key === "Escape" && laeuft) {
                e.preventDefault();
                e.stopPropagation();
                gRef.current.verwirf();
            }
            else if (istGedankeTaste(e)) {
                e.preventDefault();
                gRef.current.umschalten();
            }
        }
        // In the capture phase, so it works from inside fields and lists that keep their keys.
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
    }, []);
    useEffect(() => {
        if (g.meldung?.art !== "gesammelt")
            return;
        const uhr = setTimeout(() => gedanken.vergissMeldung(), MELDUNG_MS);
        return () => clearTimeout(uhr);
    }, [g.meldung, gedanken]);
    if (!hoert && !schreibt && !fehler && !hinweis && !g.meldung)
        return null;
    return (_jsxs("div", { className: "gedanke-leiste", "data-testid": "gedanke-leiste", children: [hoert && (_jsxs("span", { role: "status", children: [_jsx("span", { className: "gedanke-punkt", "aria-hidden": "true" }), " ", a.teil ? (_jsx("span", { className: "diktat-vorschau", "data-testid": "diktat-vorschau", children: a.teil })) : (_jsxs(_Fragment, { children: ["Ich h\u00F6re zu ", laufzeit, "."] })), " ", _jsx("kbd", { children: "Alt+G" }), " beendet, ", _jsx("kbd", { children: "Esc" }), " verwirft."] })), schreibt && _jsx("span", { role: "status", children: schreibtText(a.stand) }), hinweis && (_jsx("span", { className: "klein gedaempft", role: "status", "data-testid": "sprache-hinweis", children: hinweis })), fehler && _jsx(SpracheFehler, { text: fehler }), g.meldung?.art === "fehler" && _jsx(SpracheFehler, { text: g.meldung.text }), (fehler || g.meldung?.art === "fehler") && (_jsx("button", { className: "verweis", "data-testid": "gedanke-schliessen", onClick: () => {
                    aufnahme.vergissFehler();
                    gedanken.vergissMeldung();
                }, children: "Schlie\u00DFen" })), g.meldung?.art === "gesammelt" && (_jsxs("span", { role: "status", children: ["Gesammelt: ", g.meldung.titel, " ", _jsx("button", { className: "verweis", "data-testid": "gedanke-oeffnen", onClick: () => {
                            const id = g.meldung?.art === "gesammelt" ? g.meldung.id : null;
                            gedanken.vergissMeldung();
                            if (id)
                                onOeffne(id);
                        }, children: "Ansehen" })] }))] }));
}
