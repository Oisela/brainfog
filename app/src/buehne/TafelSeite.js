import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import "./buehne.css";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { TafelFlaeche, tauriTafelApi } from "./TafelBuehne";
import { tafelReiter } from "./tafelReiter";
import { meldeSeite } from "./zustand";
/**
 * The tab "Tafel" (0.8.11, B3): the tafeln a tutor outside the app shows, the newest large, without
 * the app's own tutor beside it. A new one appears here at once (`Buehne`); older ones of today
 * stay reachable with back and forth.
 */
export function TafelSeite({ api = tauriTafelApi }) {
    const { tafeln, pos, neu } = useSyncExternalStore(tafelReiter.abonniere, tafelReiter.stand);
    const i = pos ?? tafeln.length - 1;
    const t = tafeln[i] ?? null;
    // Before paint, so the dot in the header does not flash for a tafel that is on screen.
    useLayoutEffect(() => {
        if (neu)
            tafelReiter.gesehen();
    }, [neu]);
    // Reported like the window's content, so `wo_bin_ich` and `buehne_bild` know the tafel.
    useEffect(() => {
        meldeSeite(t);
        return () => meldeSeite(null);
    }, [t]);
    if (!t) {
        return (_jsx("section", { className: "applet-buehne", "aria-label": "Tafel", children: _jsx("p", { className: "gedaempft", children: "Noch keine Tafel. Zeigt dir der Tutor eine, steht sie hier." }) }));
    }
    return (_jsxs("section", { className: "applet-buehne", "aria-label": "Tafel", children: [_jsxs("header", { className: "applet-buehne-kopf", children: [_jsx("h2", { children: t.titel }), _jsxs("div", { className: "applet-buehne-knoepfe tafel-blaettern", children: [_jsx("button", { "aria-label": "Vorige Tafel", title: "Vorige Tafel", disabled: i === 0, onClick: () => tafelReiter.waehle(i - 1), children: "\u2190" }), _jsxs("span", { className: "gedaempft", children: [i + 1, " von ", tafeln.length] }), _jsx("button", { "aria-label": "N\u00E4chste Tafel", title: "N\u00E4chste Tafel", disabled: i === tafeln.length - 1, onClick: () => tafelReiter.waehle(i + 1), children: "\u2192" })] })] }), _jsx("div", { className: "applet-buehne-flaeche", children: _jsx(TafelFlaeche, { id: t.tafel, api: api }, `${i}-${tafelReiter.fassung(t.tafel)}`) })] }));
}
