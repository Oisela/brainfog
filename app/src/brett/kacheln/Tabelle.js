import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useContext, useSyncExternalStore } from "react";
import { protokolliere } from "../api";
import { AbgehaktKontext, BrettKontext, Text } from "../karten";
import { abonniereAuswahl, leseAuswahl, waehleZeile } from "./auswahl";
import "./graph-tabelle.css";
/** Table tile (0.6, I1): selectable rows linked to a Graph tile via `auswahl.ts` and logged as `wb_gezeigt`. */
export function TabelleKachel({ el, style }) {
    const brett = useContext(BrettKontext);
    const auswahl = useSyncExternalStore(abonniereAuswahl, leseAuswahl).get(el.id);
    // The stations of a red thread ticked off, a row each (test point 22).
    const haken = useContext(AbgehaktKontext).get(el.id);
    const tippe = (zeile) => {
        waehleZeile(el.id, zeile);
        if (brett) {
            void protokolliere({
                art: "wb_gezeigt",
                brett: brett.id,
                wer: "ich",
                stelle: { kachel: el.id, zeile },
            }).catch((f) => console.error("wb_gezeigt fehlgeschlagen:", f));
        }
    };
    const taste = (zeile) => (e) => {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            tippe(zeile);
        }
    };
    return (_jsxs("div", { className: "brett-el brett-kachel brett-tabelle", "data-id": el.id, style: style, children: [_jsxs("div", { className: "brett-kasten-titel", children: [_jsx(Text, { text: el.titel ?? "Tabelle" }), haken?.has(-1) && " ✓"] }), _jsx("div", { className: "brett-tabelle-inhalt", children: _jsxs("table", { children: [_jsx("thead", { children: _jsx("tr", { children: el.spalten.map((sp, i) => (_jsx("th", { className: typeof el.zeilen[0]?.[i] === "number" ? "zahl" : undefined, children: _jsx(Text, { text: sp.einheit ? `${sp.name} in ${sp.einheit}` : sp.name }) }, i))) }) }), _jsx("tbody", { children: el.zeilen.map((zeile, i) => {
                                const gewaehlt = auswahl === i;
                                const hak = haken?.has(i);
                                return (_jsx("tr", { "data-zeile": i, tabIndex: 0, "aria-selected": gewaehlt, className: [gewaehlt && "gewaehlt", hak && "abgehakt"].filter(Boolean).join(" ") || undefined, onPointerDown: (e) => e.stopPropagation(), onClick: () => tippe(i), onKeyDown: taste(i), children: zeile.map((zelle, c) => typeof zelle === "number" ? (_jsxs("td", { className: "zahl", children: [hak && c === 0 && _jsx(Haken, {}), zelle.toLocaleString("de-DE")] }, c)) : (_jsxs("td", { children: [hak && c === 0 && _jsx(Haken, {}), _jsx(Text, { text: zelle })] }, c))) }, i));
                            }) })] }) })] }));
}
const Haken = () => (_jsx("span", { className: "brett-haken", role: "img", "aria-label": "abgehakt", children: "\u2713" }));
