import { StateField } from "@codemirror/state";
import { showTooltip } from "@codemirror/view";
import { formelFehler, renderFormel } from "../../markdown/render";
import { formelAn } from "./mathe";
export function popupInhalt(state) {
    const sel = state.selection.main;
    if (!sel.empty || state.selection.ranges.length > 1)
        return null;
    const ort = formelAn(state, sel.head);
    if (!ort)
        return null;
    const quelle = state.sliceDoc(ort.innenVon, ort.innenBis).trim();
    if (!quelle)
        return null;
    const anzeige = ort.art !== "inline";
    return { pos: ort.bis, quelle, anzeige, fehler: formelFehler(quelle, anzeige) };
}
function tooltip(state) {
    const p = popupInhalt(state);
    if (!p)
        return null;
    return {
        pos: p.pos,
        above: false,
        strictSide: false,
        arrow: false,
        create: () => {
            const dom = document.createElement("div");
            dom.className = "cm-formel-popup";
            dom.setAttribute("aria-hidden", "true");
            const bild = document.createElement("div");
            bild.className = "cm-formel-popup-bild";
            bild.innerHTML = renderFormel(p.quelle, p.anzeige);
            dom.appendChild(bild);
            if (p.fehler) {
                const f = document.createElement("div");
                f.className = "cm-formel-popup-fehler";
                f.textContent = p.fehler.replace(/^KaTeX parse error: /, "");
                dom.appendChild(f);
            }
            return { dom };
        },
    };
}
/**
 * While the cursor is in a formula, the formula as it will look hangs below it, with KaTeX's
 * error if there is one: the source stays where the hands are, the result is one glance away.
 */
export const formelPopup = StateField.define({
    create: tooltip,
    update: (v, tr) => (tr.docChanged || tr.selection ? tooltip(tr.state) : v),
    provide: (f) => showTooltip.from(f),
});
