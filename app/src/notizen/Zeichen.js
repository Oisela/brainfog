import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
// The few small marks of the tree and the tabs. They stay here rather than in `design/SymbolBild`:
// none of them stands for a place of the app, and they are drawn smaller, on the same 20-grid.
const FORMEN = {
    pfeil: _jsx("path", { d: "M8 5.5 12.5 10 8 14.5" }),
    "notiz-neu": (_jsxs(_Fragment, { children: [_jsx("path", { d: "M11.5 3H6a1.5 1.5 0 0 0-1.5 1.5v11A1.5 1.5 0 0 0 6 17h8a1.5 1.5 0 0 0 1.5-1.5V7z" }), _jsx("path", { d: "M10 9.5v5M7.5 12h5" })] })),
    "ordner-neu": (_jsxs(_Fragment, { children: [_jsx("path", { d: "M3 6.5A1.5 1.5 0 0 1 4.5 5h3l1.5 1.5h6.5A1.5 1.5 0 0 1 17 8v6.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z" }), _jsx("path", { d: "M10 9v4.5M7.75 11.25h4.5" })] })),
    ordner: _jsx("path", { d: "M3 6h6l2 2h10v11H3z" }),
    suche: (_jsxs(_Fragment, { children: [_jsx("circle", { cx: "9", cy: "9", r: "5" }), _jsx("path", { d: "m13 13 3.5 3.5" })] })),
    zu: _jsx("path", { d: "M6 6l8 8M14 6l-8 8" }),
    plus: _jsx("path", { d: "M10 4.5v11M4.5 10h11" }),
    // Two arrows chasing each other: bring both sides to the same state.
    abgleich: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M15.5 8A6 6 0 0 0 4.8 6.5M4.5 12a6 6 0 0 0 10.7 1.5" }), _jsx("path", { d: "M4.5 3.5v3h3M15.5 16.5v-3h-3" })] })),
    haken: _jsx("path", { d: "m4 10.5 4 4 8-9" }),
    mehr: (_jsxs(_Fragment, { children: [_jsx("circle", { cx: "4.5", cy: "10", r: "1.6", fill: "currentColor", stroke: "none" }), _jsx("circle", { cx: "10", cy: "10", r: "1.6", fill: "currentColor", stroke: "none" }), _jsx("circle", { cx: "15.5", cy: "10", r: "1.6", fill: "currentColor", stroke: "none" })] })),
    notiz: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M5 3.5h7l3.5 3.5v9.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1Z" }), _jsx("path", { d: "M12 3.5V7h3.5" })] })),
};
/** Always decorative, like `SymbolBild`: the button around it carries the name. */
export function Zeichen({ name, groesse = 16 }) {
    return (_jsx("svg", { className: "zeichen", "data-zeichen": name, viewBox: "0 0 20 20", width: groesse, height: groesse, fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", focusable: "false", children: FORMEN[name] }));
}
