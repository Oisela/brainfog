import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { seiteFuerTaste } from "../einstellungen/seiten";
import { setzeKontext } from "../feedback/kontext";
import { SeiteBau } from "./SeiteBau";
import { SeiteEinblick } from "./SeiteEinblick";
import { SeiteFeatures } from "./SeiteFeatures";
import { SeiteFeedback } from "./SeiteFeedback";
import { SeiteIdeen } from "./SeiteIdeen";
import { SeiteNeuerungen } from "./SeiteNeuerungen";
import { BAU_SEITEN, bauSeiteAusHash, gemerkteBauSeite, merkeBauSeite, vergissBauHash } from "./seiten";
import "../ansichten/einstellungen.css";
import "./bau.css";
function Inhalt({ seite }) {
    if (seite === "neuerungen")
        return _jsx(SeiteNeuerungen, {});
    if (seite === "ideen")
        return _jsx(SeiteIdeen, {});
    if (seite === "feedback")
        return _jsx(SeiteFeedback, {});
    if (seite === "einblick")
        return _jsx(SeiteEinblick, {});
    if (seite === "features")
        return _jsx(SeiteFeatures, {});
    return _jsx(SeiteBau, {});
}
/** The workshop place "Bau": all about building the platform, apart from learning. */
export function Bau() {
    const [seite, setSeite] = useState(gemerkteBauSeite);
    const knoepfe = useRef(new Map());
    const aktuell = BAU_SEITEN.find((s) => s.id === seite) ?? BAU_SEITEN[0];
    useEffect(() => {
        merkeBauSeite(seite);
        // A feedback written here says which page it was about.
        setzeKontext({ ansicht: `bau/${seite}` });
    }, [seite]);
    useEffect(() => vergissBauHash, []);
    // A link that sets `#bau/<seite>` while Bau is open switches the page.
    useEffect(() => {
        function onHash() {
            const ziel = bauSeiteAusHash(location.hash);
            if (ziel)
                setSeite(ziel);
        }
        window.addEventListener("hashchange", onHash);
        return () => window.removeEventListener("hashchange", onHash);
    }, []);
    function onKey(e) {
        const ziel = seiteFuerTaste(seite, e.key, BAU_SEITEN);
        if (!ziel)
            return;
        e.preventDefault();
        setSeite(ziel);
        knoepfe.current.get(ziel)?.focus();
    }
    return (_jsx("section", { className: "ansicht einstellungen", children: _jsxs("div", { className: "einstellungen-raster", children: [_jsxs("aside", { className: "einstellungen-index", "aria-label": "Seiten im Bau", children: [_jsx("h1", { className: "einstellungen-titel", children: "Bau" }), _jsx("div", { role: "tablist", "aria-orientation": "vertical", "aria-label": "Bau", onKeyDown: onKey, children: BAU_SEITEN.map((s) => (_jsxs("button", { ref: (el) => {
                                    if (el)
                                        knoepfe.current.set(s.id, el);
                                    else
                                        knoepfe.current.delete(s.id);
                                }, type: "button", role: "tab", id: `bau-tab-${s.id}`, "aria-selected": s.id === seite, "aria-controls": "bau-seite", tabIndex: s.id === seite ? 0 : -1, "data-testid": `bau-${s.id}`, onClick: () => setSeite(s.id), children: [_jsx("span", { className: `einstellungen-symbol-huelle symbol-${s.id}`, "aria-hidden": "true", children: _jsx(SymbolBild, { name: s.symbol, groesse: 18 }) }), s.titel] }, s.id))) }), _jsx("p", { className: "klein gedaempft", children: "Hier geht es um das Bauen der Plattform, nicht ums Lernen." })] }), _jsxs("div", { className: "einstellungen-inhalt", role: "tabpanel", id: "bau-seite", "aria-labelledby": `bau-tab-${seite}`, "data-seite": seite, children: [_jsxs("header", { className: "einstellungen-seite-kopf", children: [_jsx("h2", { children: aktuell.titel }), _jsx("p", { className: "einstellungen-untertitel", children: aktuell.kurz })] }), _jsx("div", { className: "einstellungen-spalten", children: _jsx(Inhalt, { seite: seite }) })] })] }) }));
}
