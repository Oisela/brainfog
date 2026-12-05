import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { AppletRahmen } from "./AppletRahmen";
import { selbsttest } from "./selbsttest";
import { testFeder } from "./test-applet";
function aktuellesSchema() {
    return document.documentElement.dataset.theme === "hell" ? "hell" : "dunkel";
}
/** Follows the theme set in the settings (`data-theme` on <html>). */
function useFarbschema() {
    const [schema, setSchema] = useState(aktuellesSchema);
    useEffect(() => {
        const beobachter = new MutationObserver(() => setSchema(aktuellesSchema()));
        beobachter.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
        return () => beobachter.disconnect();
    }, []);
    return schema;
}
/**
 * Playground for the applet bridge until the lesson player (L3) exists: the test applet
 * without a wette, plus a test bench for lock, hiding and the self test.
 */
export function Spielwiese() {
    const farbschema = useFarbschema();
    const [sperre, setSperre] = useState(false);
    const [ausblenden, setAusblenden] = useState([]);
    const [ergebnis, setErgebnis] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    function schalte(teil) {
        setAusblenden((a) => (a.includes(teil) ? a.filter((t) => t !== teil) : [...a, teil]));
    }
    async function pruefe() {
        setLaeuft(true);
        setErgebnis(null);
        setErgebnis(await selbsttest(testFeder));
        setLaeuft(false);
    }
    return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Spielwiese (nur in der Entwicklungsversion)" }), _jsx("p", { className: "gedaempft", children: "Das Test-Federpendel, ohne Wette. Die installierte App zeigt diesen Teil nicht." }), _jsx(AppletRahmen, { applet: testFeder, farbschema: farbschema, sperre: sperre, ausblenden: ausblenden }), _jsxs("details", { className: "applet-pruefstand", children: [_jsx("summary", { className: "gedaempft", children: "Pr\u00FCfstand" }), _jsxs("div", { className: "applet-pruefstand-inhalt", children: [_jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: sperre, onChange: (e) => setSperre(e.target.checked) }), " Sperre"] }), _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: ausblenden.includes("regler"), onChange: () => schalte("regler") }), " ", "Regler ausblenden"] }), _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: ausblenden.includes("werte"), onChange: () => schalte("werte") }), " ", "Werte ausblenden"] }), _jsx("button", { onClick: () => void pruefe(), disabled: laeuft, children: "Selbsttest" }), ergebnis && (_jsx("p", { className: "applet-selbsttest", "data-ok": ergebnis.ok ? "1" : "0", role: "status", children: ergebnis.ok ? "Selbsttest bestanden." : `Selbsttest fehlgeschlagen: ${ergebnis.fehler.join("; ")}` }))] })] })] }));
}
