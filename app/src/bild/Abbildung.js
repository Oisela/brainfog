import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useContext, useEffect, useMemo, useState } from "react";
import { useFarbschema } from "../lernen/farbschema";
import { Markdown } from "../markdown/Markdown";
import { alsDataUrl, dateiname, lade, tinte } from "./bild";
import { BildDialog, BildKontext, bildKlasse } from "./BildDialog";
/** Loads an image once per path and follows the theme (SVG ink color) without reloading. */
export function useBildUrl(pfad) {
    const lader = useContext(BildKontext);
    const schema = useFarbschema();
    const [bytes, setBytes] = useState(null);
    useEffect(() => {
        let aus = false;
        lade(lader, pfad).then((daten) => !aus && setBytes({ pfad, daten }), () => !aus && setBytes({ pfad, daten: null }));
        return () => {
            aus = true;
        };
    }, [lader, pfad]);
    const url = useMemo(() => (bytes?.pfad === pfad && bytes.daten ? alsDataUrl(bytes.daten, pfad, tinte()) : null), 
    // The theme is not read inside directly; the ink color changes with it.
    [bytes, pfad, schema]);
    if (!bytes || bytes.pfad !== pfad)
        return { art: "laedt" };
    return url ? { art: "da", url } : { art: "fehlt" };
}
/** A `:::bild` of a step: the image at most as wide as the text column, a click enlarges it. */
export function Abbildung({ pfad, text }) {
    if (pfad === null) {
        return (_jsx("p", { className: "abbildung-verdeckt gedaempft", "data-testid": "bild-verdeckt", children: "Hier kommt ein Bild. Skizziere es zuerst selbst." }));
    }
    return _jsx(SichtbaresBild, { pfad: pfad, text: text });
}
function SichtbaresBild({ pfad, text }) {
    const lage = useBildUrl(pfad);
    const [gross, setGross] = useState(false);
    const name = dateiname(pfad);
    const alt = text?.trim() || name;
    return (_jsxs("figure", { className: "abbildung", "data-bild": pfad, children: [lage.art === "da" ? (_jsx("button", { className: "abbildung-knopf", onClick: () => setGross(true), title: "Vergr\u00F6\u00DFern", children: _jsx("img", { className: `abbildung-bild ${bildKlasse(pfad)}`, src: lage.url, alt: alt }) })) : lage.art === "laedt" ? (_jsx("div", { className: "abbildung-platz gedaempft", children: "Bild l\u00E4dt \u2026" })) : (_jsxs("div", { className: "abbildung-platz abbildung-fehlt gedaempft", "data-testid": "bild-fehlt", children: ["Bild fehlt: ", _jsx("code", { children: name })] })), text && (_jsx("figcaption", { children: _jsx(Markdown, { text: text }) })), gross && lage.art === "da" && (_jsx(BildDialog, { url: lage.url, alt: alt, klasse: bildKlasse(pfad), onSchliessen: () => setGross(false) }))] }));
}
