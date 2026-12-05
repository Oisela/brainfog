import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { PdfFenster } from "../ansichten/PdfFenster";
import { ladePdf } from "../ansichten/pdf-laden";
import { pdfLesen } from "../api";
import { Dialog } from "../design/Dialog";
import { EINHEIT } from "./geometrie";
import { pdfLeiste } from "./pdf-leiste";
import { Text } from "./karten";
import "./karten-k2.css";
/** No page wider than this, however small the cut-out: pdf.js would be asked for an absurd zoom. */
const HOECHSTENS_PX = 2400;
/**
 * Card `ausschnitt` (BRETT-K2): the page of the PDF through the app's one PDF path (`pdf_lesen`,
 * pdf.js), cut to `bereich`, with the source below and "Im PDF öffnen" (the PDF view, `PdfFenster`,
 * with the place framed; on the page "Tutor" the sidebar beside the board, A8). A PDF missing on this device or kept back shows the element's text.
 */
export function AusschnittKarte({ el, style }) {
    const [lage, setLage] = useState({ art: "laedt" });
    const [offen, setOffen] = useState(false);
    const [pdfFehler, setPdfFehler] = useState(null);
    const leinwand = useRef(null);
    const { x, y, b, h } = el.bereich;
    const breite = el.b * EINHEIT;
    // Drawn already: a new width (he resizes the tile, F38) keeps the picture, scaled, until he stops.
    const gezeigt = lage.art === "da";
    useEffect(() => {
        let aktuell = true;
        // Cancels a drawing still running when the card goes or changes.
        let schliesse;
        if (!gezeigt)
            setLage({ art: "laedt" });
        const neu = () => invoke("brett_ausschnitt_pdf", { quelle: el.quelle })
            .then(async (datei) => {
            if (!aktuell)
                return;
            if (!gezeigt)
                setLage({ art: "laedt", datei });
            try {
                const d = await ladePdf(await pdfLesen(datei));
                schliesse = d.schliesse;
                // Closed as soon as the cut-out is drawn: no pdf.js document and worker per tile on the board.
                try {
                    if (!aktuell)
                        return;
                    if (el.seite > d.seiten)
                        throw `Das PDF hat nur ${d.seiten} Seiten, nicht ${el.seite}.`;
                    // shortcut: drawn once at the card's width, so a deep zoom on the board blurs; upgrade with a redraw on zoom.
                    await d.zeichne(el.seite, leinwand.current, Math.min(breite / b, HOECHSTENS_PX), { x, y, b, h });
                }
                finally {
                    d.schliesse();
                }
                if (aktuell)
                    setLage({ art: "da", datei });
            }
            catch (e) {
                if (aktuell)
                    setLage({ art: "fehlt", titel: "PDF fehlt", grund: String(e), datei });
            }
        }, 
        // The core refuses a source that is gone and the PDF of an exam kept back.
        (e) => aktuell && setLage({ art: "fehlt", titel: String(e).includes("zurückgehalten") ? "PDF gesperrt" : "PDF fehlt", grund: String(e) }));
        // Each drawing reads the whole PDF: while he drags the corner, only once he stops.
        let warte;
        if (gezeigt)
            warte = setTimeout(neu, 300);
        else
            void neu();
        return () => {
            aktuell = false;
            clearTimeout(warte);
            schliesse?.();
        };
    }, [el.quelle, el.seite, breite, x, y, b, h]);
    const datei = lage.datei;
    const pfad = datei ?? el.quelle;
    return (_jsxs("div", { className: "brett-el brett-ausschnitt", "data-id": el.id, style: style, role: "figure", "aria-label": `Ausschnitt: ${el.text}`, children: [_jsxs("div", { className: "brett-ausschnitt-bild", children: [_jsx("canvas", { ref: leinwand, hidden: lage.art !== "da" }), lage.art === "laedt" && _jsx("p", { className: "gedaempft", children: "PDF wird geladen \u2026" }), lage.art === "fehlt" && (_jsxs("div", { className: "brett-ausschnitt-ersatz", children: [_jsx("span", { className: "etikett", children: lage.titel }), _jsx("p", { children: _jsx(Text, { text: el.text }) }), _jsx("span", { className: "mono gedaempft", children: lage.grund })] }))] }), _jsx("p", { className: "brett-ausschnitt-quelle", children: lage.art === "da" ? (_jsxs("button", { type: "button", className: "verweis", "aria-label": "Im PDF \u00F6ffnen", title: `${pfad}: im PDF öffnen`, onPointerDown: (e) => e.stopPropagation(), onClick: () => (pdfLeiste.da() ? pdfLeiste.zeige(lage.datei, el.seite, "ich", { bereich: el.bereich }) : setOffen(true)), children: [pfad.split("/").pop(), ", S. ", el.seite] })) : (_jsxs("span", { className: "gedaempft", title: pfad, children: [pfad.split("/").pop(), ", S. ", el.seite] })) }), _jsx("span", { className: "brett-ausschnitt-groesse", title: "Ziehen: gr\u00F6\u00DFer oder kleiner", "aria-hidden": true }), offen && datei && (_jsxs(Dialog, { className: "dialog brett-ausschnitt-pdf", label: `PDF ${datei}`, onSchliessen: () => setOffen(false), portal: true, children: [_jsx("button", { type: "button", onClick: () => setOffen(false), children: "Schlie\u00DFen" }), _jsx(PdfFenster, { datei: datei, seite: el.seite, sprung: { seite: el.seite, nr: 1, markiere: { bereich: el.bereich } }, onFehler: setPdfFehler }), pdfFehler && _jsx("p", { className: "fehler", children: pdfFehler })] }))] }));
}
