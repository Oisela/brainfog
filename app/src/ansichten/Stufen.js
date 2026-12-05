import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { stufenKlasse, stufenWort, stufenZeichen, themenStand, } from "./faecher-darstellung";
/** Small stage mark: color, form and letter (readable without color). */
export function StufenMarke({ stufe }) {
    return (_jsx("span", { className: `mk mk-${stufenKlasse(stufe)}`, title: stufenWort(stufe), "aria-label": stufenWort(stufe), children: stufenZeichen(stufe) }));
}
const TEILE = [
    ["a", "A", "A"],
    ["av", "A?", "A?"],
    ["h", "H", "H"],
    ["c", "C", "C"],
    ["offen", "offen", null],
];
/** Stage bar of a subject (topics, most done first) with the counts underneath. */
export function StufenBalken({ themen }) {
    const s = themenStand(themen);
    const text = TEILE.filter(([k]) => s[k] > 0)
        .map(([k, name]) => `${s[k]} ${name}`)
        .join(", ");
    return (_jsxs("div", { className: "stufen-balken", children: [_jsx("div", { className: "sbar", role: "img", "aria-label": text || "noch keine Themen", title: text, children: s.gesamt > 0 &&
                    TEILE.filter(([k]) => k !== "offen" && s[k] > 0).map(([k]) => (_jsx("i", { className: `s-${k}`, style: { width: `${(s[k] / s.gesamt) * 100}%` } }, k))) }), _jsx("ul", { className: "zaehler", "aria-hidden": "true", children: TEILE.map(([k, name, stufe]) => (_jsxs("li", { className: s[k] === 0 ? "null" : undefined, children: [_jsx(StufenMarke, { stufe: stufe }), _jsx("b", { children: s[k] }), k === "offen" && _jsx("span", { children: name })] }, k))) })] }));
}
