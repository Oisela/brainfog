import { jsx as _jsx } from "react/jsx-runtime";
import { toCanvas } from "html-to-image";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { BlattInhalt, passeFormelnAn } from "./Loesungsblatt";
import { SCHRIFTEN } from "./loesungsblatt-schriften";
// The solution sheet as A4 pages for its PDF (0.8.21, A1b): laid out as the tile lays it out, in a
// page outside the window, drawn into pictures; the core puts them into the PDF beside the exercise
// sheet. So the PDF shows the formulas, colours and marks as on the screen.
/** A4 at 96 px per inch, as CSS lays it out; each page drawn at this many pixels per CSS pixel. */
export const A4_BREITE = 794;
export const A4_HOEHE = Math.round((A4_BREITE * 297) / 210);
const DICHTE = 2;
const JPEG_QUALITAET = 0.92;
/**
 * Where the pages end, in CSS pixels from the top of the sheet: as late as the page allows, but
 * between two blocks (a heading, a line), never through one; a block taller than a page is cut.
 * `oben` is the room the pages after the first leave free at the top.
 */
export function seitenUmbrueche(bloecke, gesamt, seite, oben = 0) {
    const enden = [];
    let start = 0;
    while (gesamt - start > (enden.length ? seite - oben : seite)) {
        const platz = start + (enden.length ? seite - oben : seite);
        const passt = bloecke.filter((b) => b.unten <= platz && b.unten > start).map((b) => b.unten);
        // Between two blocks; a block taller than a page is cut where the page ends.
        const ende = passt.length ? Math.max(...passt) : platz;
        enden.push(ende);
        start = ende;
    }
    enden.push(gesamt);
    return enden;
}
/** The sheet's A4 pages as JPEG, base64 without the `data:` prefix. */
export async function seitenAlsJpeg(blatt) {
    const huelle = document.createElement("div");
    // Laid out but not seen: outside the window, not hidden (a hidden page has no layout).
    huelle.style.cssText = `position:fixed;left:-${A4_BREITE * 3}px;top:0;width:${A4_BREITE}px`;
    const seite = document.createElement("div");
    seite.className = "brett-el brett-loesungsblatt lb-druck";
    seite.style.cssText = `position:relative;width:${A4_BREITE}px;min-height:${A4_HOEHE}px`;
    huelle.append(seite);
    document.body.append(huelle);
    const root = createRoot(seite);
    try {
        flushSync(() => root.render(_jsx(BlattInhalt, { blatt: blatt, oeffne: () => { } })));
        await document.fonts?.ready;
        passeFormelnAn(seite);
        const oben = seite.getBoundingClientRect().top;
        const bloecke = [...seite.querySelectorAll(".lb-titel, .lb-ueberschrift, .lb-zeile")].map((e) => {
            const r = e.getBoundingClientRect();
            return { oben: r.top - oben, unten: r.bottom - oben };
        });
        const gesamt = Math.max(seite.scrollHeight, A4_HOEHE);
        const rand = parseFloat(getComputedStyle(seite).paddingTop) || 0;
        const enden = seitenUmbrueche(bloecke, gesamt, A4_HOEHE, rand);
        const bild = await toCanvas(seite, { pixelRatio: DICHTE, fontEmbedCSS: SCHRIFTEN, backgroundColor: "#ffffff", width: A4_BREITE, height: gesamt });
        const seiten = [];
        let start = 0;
        for (const [i, ende] of enden.entries()) {
            const leinwand = document.createElement("canvas");
            leinwand.width = A4_BREITE * DICHTE;
            leinwand.height = A4_HOEHE * DICHTE;
            const ctx = leinwand.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, leinwand.width, leinwand.height);
            const versatz = i === 0 ? 0 : rand;
            const h = ende - start;
            ctx.drawImage(bild, 0, start * DICHTE, A4_BREITE * DICHTE, h * DICHTE, 0, versatz * DICHTE, A4_BREITE * DICHTE, h * DICHTE);
            seiten.push(leinwand.toDataURL("image/jpeg", JPEG_QUALITAET).replace(/^data:image\/jpeg;base64,/, ""));
            start = ende;
        }
        return seiten;
    }
    finally {
        root.unmount();
        huelle.remove();
    }
}
