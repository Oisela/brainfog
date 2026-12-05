import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { spanneText, standText, wetterText } from "../ansichten/infofeld-text";
import { istMondzeit } from "./szene";
const MOND = _jsx("path", { d: "M38 30a16 16 0 1 1-18-20 13 13 0 0 0 18 20z" });
const WOLKE_KLEIN = _jsx("path", { d: "M14 28a8 8 0 0 1-1-16 11 11 0 0 1 21 3 6.5 6.5 0 0 1-1 13z" });
const BILDER = {
    klar: (_jsxs(_Fragment, { children: [_jsx("circle", { cx: "24", cy: "24", r: "9" }), _jsx("path", { d: "M24 5v6M24 37v6M5 24h6M37 24h6M10.5 10.5l4.3 4.3M33.2 33.2l4.3 4.3M10.5 37.5l4.3-4.3M33.2 14.8l4.3-4.3" })] })),
    wolken: _jsx("path", { d: "M14 36a9 9 0 0 1-1-18 12 12 0 0 1 23 3 7.5 7.5 0 0 1-1 15z" }),
    regen: (_jsxs(_Fragment, { children: [WOLKE_KLEIN, _jsx("path", { d: "M17 34l-2 7M25 34l-2 7M33 34l-2 7" })] })),
    schnee: (_jsxs(_Fragment, { children: [WOLKE_KLEIN, _jsx("path", { d: "M16 36h.01M24 34h.01M32 36h.01M20 42h.01M28 42h.01", strokeWidth: "3.4" })] })),
    nebel: _jsx("path", { d: "M9 16h30M6 24h36M11 32h26M15 40h18" }),
};
const minus = (text) => text.replaceAll("-", "−");
const grad = (g) => minus(`${g}°`);
/** Now, the range of today and three coming hours, on the sky itself. */
export function WetterZeile({ wetter, stunde }) {
    const spanne = spanneText(wetter);
    const alt = standText(wetter.stand_tage);
    return (_jsxs("div", { className: "heute-wetter", role: "group", "aria-label": `Wetter: ${wetterText(wetter)}`, "data-testid": "wetterzeile", children: [_jsx("svg", { viewBox: "0 0 48 48", fill: "none", stroke: "currentColor", strokeWidth: "2.2", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: wetter.art === "klar" && istMondzeit(stunde) ? MOND : BILDER[wetter.art] }), _jsx("span", { className: "heute-grad", children: grad(wetter.grad) }), _jsxs("span", { className: "heute-wettertext", children: [_jsx("span", { children: wetter.text }), spanne && _jsx("span", { children: minus(spanne) }), alt && _jsx("span", { children: alt })] }), wetter.stunden.length > 0 && (_jsx("span", { className: "heute-stunden", children: wetter.stunden.map((s) => (_jsxs("span", { children: [_jsx("b", { children: grad(s.grad) }), s.uhr, " Uhr"] }, s.uhr))) }))] }));
}
