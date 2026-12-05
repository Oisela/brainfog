import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import "katex/dist/katex.min.css";
import "./markdown.css";
import { alsDataUrl, dateiname, lade, tinte } from "../bild/bild";
import { BildDialog, BildKontext, bildKlasse } from "../bild/BildDialog";
import { useFarbschema } from "../lernen/farbschema";
import { linkOeffnen } from "../link/oeffnen";
import { renderMarkdown } from "./render";
/** Vault Markdown as reading text. All links are handled here, the webview never navigates. */
export function Markdown({ text, onLink, onExtern, titelVon, titelStand, latexKlammern }) {
    // Read through a ref so an inline `titelVon` does not re-render the whole text each time.
    const titel = useRef(titelVon);
    titel.current = titelVon;
    const html = useMemo(() => renderMarkdown(text, { titelVon: (id) => titel.current?.(id), latexKlammern }), 
    // titelStand is not read inside, it only invalidates the cached HTML.
    [text, titelStand, latexKlammern]);
    const wurzel = useRef(null);
    const lader = useContext(BildKontext);
    const schema = useFarbschema();
    const [gross, setGross] = useState(null);
    const [linkFehler, setLinkFehler] = useState(null);
    // `![…](anhang/…)` renders as a placeholder; fill it with the image once it has loaded.
    // The theme is a dependency because SVGs carry the ink color in their data URL.
    useEffect(() => {
        const plaetze = wurzel.current?.querySelectorAll("span.anhang-bild[data-anhang]");
        if (!plaetze?.length)
            return;
        let aus = false;
        const farbe = tinte();
        for (const platz of plaetze) {
            const pfad = platz.dataset.anhang;
            lade(lader, pfad).then((bytes) => {
                if (aus)
                    return;
                const img = document.createElement("img");
                img.className = `anhang-img ${bildKlasse(pfad)}`;
                img.src = alsDataUrl(bytes, pfad, farbe);
                img.alt = platz.dataset.alt || dateiname(pfad);
                platz.classList.remove("fehlt");
                platz.replaceChildren(img);
            }, () => {
                if (aus)
                    return;
                platz.classList.add("fehlt");
                platz.textContent = `Bild fehlt: ${dateiname(pfad)}`;
            });
        }
        return () => {
            aus = true;
        };
    }, [html, lader, schema]);
    function onClick(e) {
        const bild = e.target.closest("img.anhang-img");
        if (bild instanceof HTMLImageElement) {
            const klasse = bild.classList.contains("bild-raster") ? "bild-raster" : "bild-svg";
            setGross({ url: bild.src, alt: bild.alt, klasse });
            return;
        }
        const a = e.target.closest("a");
        if (!a)
            return;
        e.preventDefault();
        const id = a.dataset.id;
        if (id !== undefined)
            onLink?.(id);
        else if (a.dataset.extern && onExtern)
            onExtern(a.dataset.extern);
        else if (a.dataset.extern) {
            // No caller passed onExtern, so web links in lessons and notes did nothing (Karte 1343).
            setLinkFehler(null);
            linkOeffnen(a.dataset.extern).catch((err) => setLinkFehler(err.message));
        }
    }
    return (_jsxs(_Fragment, { children: [_jsx("div", { className: "lesetext", ref: wurzel, onClick: onClick, 
                // Middle click would open a new window for target=_blank.
                onAuxClick: (e) => e.target.closest("a") && e.preventDefault(), 
                // The HTML comes from renderMarkdown: raw HTML escaped, KaTeX restricted by `trust`.
                dangerouslySetInnerHTML: { __html: html } }), linkFehler && (_jsx("p", { className: "klein fehler", role: "alert", children: linkFehler })), gross && _jsx(BildDialog, { ...gross, onSchliessen: () => setGross(null) })] }));
}
