import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { createContext, useRef } from "react";
import { Dialog } from "../design/Dialog";
import { istSvg, tauriBildLader } from "./bild";
import "./bild.css";
/** Where images come from; tests swap in a fake. */
export const BildKontext = createContext(tauriBildLader);
/** Raster images keep a light ground on the dark theme; SVGs follow the ink color. */
export function bildKlasse(pfad) {
    return istSvg(pfad) ? "bild-svg" : "bild-raster";
}
/** Share of the window the enlarged image may take (the close button sits below it). */
export const GROSS_BREITE = 0.92;
export const GROSS_HOEHE = 0.86;
/**
 * Size of an enlarged raster image: as large as the window allows, keeping its aspect ratio,
 * but at most twice its natural size so a small image does not turn into blur. `null` for
 * SVGs, which fill the free space by CSS (`object-fit`) and stay sharp at any size, and for
 * images without a known size.
 */
export function grossGroesse(klasse, breite, hoehe, fensterBreite, fensterHoehe) {
    if (klasse !== "bild-raster" || !(breite > 0 && hoehe > 0))
        return null;
    const faktor = Math.min(2, (fensterBreite * GROSS_BREITE) / breite, (fensterHoehe * GROSS_HOEHE) / hoehe);
    return { breite: Math.round(breite * faktor), hoehe: Math.round(hoehe * faktor) };
}
/**
 * The enlarged image. Esc closes it and nothing else: the player's Esc (skip the step) must
 * not fire, so the key is taken in the capture phase before the player's own handler.
 */
export function BildDialog({ url, alt, klasse, onSchliessen }) {
    const zu = useRef(null);
    return (_jsxs(Dialog, { portal: true, schleier: false, className: "bild-dialog", label: alt, onSchliessen: onSchliessen, fokusAuf: zu, onClick: onSchliessen, children: [_jsx("img", { className: klasse, src: url, alt: alt, onLoad: (e) => {
                    const img = e.currentTarget;
                    const groesse = grossGroesse(klasse, img.naturalWidth, img.naturalHeight, window.innerWidth, window.innerHeight);
                    if (groesse) {
                        img.style.width = `${groesse.breite}px`;
                        img.style.height = `${groesse.hoehe}px`;
                    }
                } }), _jsxs("button", { ref: zu, className: "bild-dialog-zu", onClick: onSchliessen, children: ["Schlie\u00DFen ", _jsx("kbd", { children: "Esc" })] })] }));
}
