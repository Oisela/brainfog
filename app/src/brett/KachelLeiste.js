import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { farbe } from "./karten";
import "./kachel-leiste.css";
// The bar above the chosen tile (0.8.9, A1; docs/nachbau/obsidian-canvas.md, Teil 1). Behaviour
// after Obsidian Canvas, nothing taken from it. Later pieces add their buttons (A2 "Bearbeiten" of a note).
/** The fixed colors of the format (seven strong, then the soft ones of 0.8.20), no color first; no own color (24. 11.). */
export const FARBWAHL = [
    [null, "Keine Farbe"],
    ["accent", "Akzent"],
    ["gruen", "Grün"],
    ["orange", "Orange"],
    ["pink", "Pink"],
    ["rot", "Rot"],
    ["ink", "Tinte"],
    ["muted", "Grau"],
    ["gelb", "Gelb"],
    ["blau", "Blau"],
    ["himmelblau", "Himmelblau"],
    ["tuerkis", "Türkis"],
    ["hellgruen", "Hellgrün"],
    ["mint", "Mint"],
    ["sand", "Sand"],
    ["pfirsich", "Pfirsich"],
    ["rosa", "Rosa"],
    ["lila", "Lila"],
    ["lavendel", "Lavendel"],
];
// Text and formulas show their color as the color of the writing (Zeichenregel 6), drawings and
// boxes draw in it: only the other tiles get a frame and a tint.
const OHNE_RAHMEN = new Set(["text", "formel", "zeile", "kasten", "pfeil", "pfad", "strich", "gruppe"]);
export const mitRahmen = (el) => !OHNE_RAHMEN.has(el.art);
/** The file a tile shows, with its ending, for the grey name above it; the file tiles of A2 to A4 add a row. */
export function dateiname(el) {
    return el.art === "bild" ? el.pfad.split("/").at(-1) : undefined;
}
/**
 * The floating bar, its middle at (`links`, `oben`) on screen, above the tile: remove, color, zoom,
 * and "Bearbeiten" when `bearbeite` is given. A connection (`art`) brings its own buttons as
 * `children`, and `gesperrt` when the tutor laid it. Its own clicks never reach the board below.
 */
export function KachelLeiste({ el, links, oben, entferne, zoome, faerbe, bearbeite, art = "Kachel", gesperrt = false, children, }) {
    const [offen, setOffen] = useState(false);
    // An unknown color word draws as none (bretter.md), so it is marked as none.
    const jetzt = farbe(el.farbe) ? el.farbe : null;
    const halt = (e) => e.stopPropagation();
    return (_jsxs("div", { className: "kachel-leiste", style: { left: links, top: oben }, onPointerDown: halt, onDoubleClick: halt, children: [_jsxs("div", { role: "toolbar", "aria-label": art, className: "kachel-leiste-knoepfe", children: [_jsx("button", { type: "button", "aria-label": "Entfernen", title: "Entfernen", onClick: entferne, disabled: gesperrt, children: _jsx(SymbolBild, { name: "papierkorb" }) }), _jsx("button", { type: "button", "aria-label": "Farbe", title: "Farbe", "aria-expanded": offen, disabled: gesperrt, onClick: () => setOffen((o) => !o), children: _jsx("span", { className: `kachel-farbpunkt${jetzt ? "" : " keine"}`, style: { color: farbe(jetzt) }, "aria-hidden": "true" }) }), _jsx("button", { type: "button", "aria-label": "Auf die Kachel zoomen", title: "Auf die Kachel zoomen", onClick: zoome, children: _jsx(SymbolBild, { name: "vergroessern" }) }), bearbeite && (_jsx("button", { type: "button", "aria-label": "Bearbeiten", title: "Bearbeiten", onClick: bearbeite, children: _jsx(SymbolBild, { name: "stift" }) })), children] }), offen && (_jsx("div", { className: "kachel-farben", role: "group", "aria-label": `Farbe der ${art}`, children: FARBWAHL.map(([f, name]) => (_jsx("button", { type: "button", "aria-label": name, "aria-pressed": f === jetzt, className: `kachel-farbpunkt${f ? "" : " keine"}`, style: { color: farbe(f) }, onClick: () => {
                        setOffen(false);
                        faerbe(f);
                    } }, name))) }))] }));
}
