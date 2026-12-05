import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { ARTEN } from "./abgleich";
/** The words of the kinds the app gives on its own (`lern_core::dateien::APP_ARTEN`). */
const APP_ARTEN = { whiteboard: "Whiteboard", applet: "Applet", lektion: "Lektion" };
/**
 * The kind a folder right in a Cortex gives, if the app made and fills it (`CORTEX_ORDNER` beside
 * `APP_ARTEN` in `lern_core::dateien`, compared without case as there).
 */
export const appOrdnerArt = (name) => ({ whiteboards: "whiteboard", applets: "applet", lektionen: "lektion" })[name.toLowerCase()];
// One quiet mark per kind (0.5, 12), on the 20-grid of `notizen/Zeichen`.
const FORMEN = {
    skript: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M5 3.5h10v13H5z" }), _jsx("path", { d: "M7.5 7.5h5M7.5 10.5h5M7.5 13.5h3" })] })),
    uebungsblatt: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M13.5 3.5l3 3-9 9h-3v-3z" }), _jsx("path", { d: "M11.5 5.5l3 3" })] })),
    altpruefung: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M7 4.5H5v12h10v-12h-2" }), _jsx("path", { d: "M7.5 3h5v3h-5z" }), _jsx("path", { d: "m7.5 11 2 2 3.5-4" })] })),
    notiz: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M5 3.5h7l3.5 3.5v9.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1Z" }), _jsx("path", { d: "M12 3.5V7h3.5" })] })),
    buch: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M3.5 4.5h4.5A2 2 0 0 1 10 6.5v10a1.5 1.5 0 0 0-1.5-1.5h-5z" }), _jsx("path", { d: "M16.5 4.5H12a2 2 0 0 0-2 2v10a1.5 1.5 0 0 1 1.5-1.5h5z" })] })),
    sonstiges: _jsx("circle", { cx: "10", cy: "10", r: "3" }),
    whiteboard: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M3.5 4h13v9h-13z" }), _jsx("path", { d: "M7 17l3-4 3 4" })] })),
    applet: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M4 4h12v12H4z" }), _jsx("path", { d: "M8.5 7.5v5l4-2.5z" })] })),
    lektion: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M2.5 8 10 4.5 17.5 8 10 11.5z" }), _jsx("path", { d: "M5.5 9.5v3.5c0 1 2 2.5 4.5 2.5s4.5-1.5 4.5-2.5V9.5" })] })),
    // A tray: files that came in and wait to be filed.
    neu: (_jsxs(_Fragment, { children: [_jsx("path", { d: "M3 11.5 5 4.5h10l2 7v4H3z" }), _jsx("path", { d: "M3 11.5h4l1 2h4l1-2h4" })] })),
};
/** The word of a kind, also for kinds the app gives; an unknown one as it is. */
export const artWort = (art) => ARTEN[art] ?? APP_ARTEN[art] ?? art;
/** The mark of a kind; its word is the name for screen readers. `art` `"neu"` is the tray, decorative. */
export function ArtZeichen({ art }) {
    const name = art === "neu" ? undefined : artWort(art);
    return (_jsx("svg", { className: "zeichen", "data-art": art, viewBox: "0 0 20 20", width: 16, height: 16, fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round", strokeLinejoin: "round", role: name ? "img" : undefined, "aria-label": name, "aria-hidden": name ? undefined : "true", focusable: "false", children: FORMEN[art] ?? FORMEN.sonstiges }));
}
