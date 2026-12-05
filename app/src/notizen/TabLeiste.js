import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { flushSync } from "react-dom";
import { Zeichen } from "./Zeichen";
import "./reiter.css";
/**
 * The open notes above the page, as in Obsidian: a click shows one, the cross or the middle
 * button closes it. Arrow keys move between them, Delete closes the one with the focus.
 * On the right it shows the save status and the actions of the page (entwuerfe/gesamt, UI-G-8).
 */
export function TabLeiste({ tabs, aktiv, titelVon, onWaehle, onSchliesse, status, links, aktionen }) {
    function onTaste(e, i) {
        const zu = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : null;
        if (zu !== null) {
            e.preventDefault();
            const id = tabs[(zu + tabs.length) % tabs.length];
            // The bar sits in the page, which is rebuilt for each tab: render it now, then focus the new one.
            flushSync(() => onWaehle(id));
            // IDs are ULIDs, safe in a selector.
            document.querySelector(`[role="tablist"] [data-tab="${id}"] [role="tab"]`)?.focus();
        }
        else if (e.key === "Delete") {
            e.preventDefault();
            onSchliesse(tabs[i]);
        }
    }
    return (_jsxs("div", { className: "tab-leiste", children: [links && _jsx("div", { className: "tab-rand-links", children: links }), _jsx("div", { className: "tabs", role: "tablist", "aria-label": "Offene Notizen", "data-testid": "notiz-tabs", children: tabs.map((id, i) => {
                    const titel = titelVon(id);
                    const an = id === aktiv;
                    return (_jsxs("div", { className: "tab", "data-tab": id, "data-aktiv": an ? "" : undefined, 
                        // The middle button closes, as in every browser; on mouse down it would scroll.
                        onMouseDown: (e) => {
                            if (e.button === 1)
                                e.preventDefault();
                        }, onAuxClick: (e) => {
                            if (e.button === 1)
                                onSchliesse(id);
                        }, children: [_jsx("button", { className: "tab-name", role: "tab", "aria-selected": an, tabIndex: an || (aktiv === null && i === 0) ? 0 : -1, title: titel, "data-testid": "notiz-tab", onClick: () => onWaehle(id), onKeyDown: (e) => onTaste(e, i), children: titel }), _jsx("button", { className: "tab-zu", "aria-label": `${titel} schließen`, title: "Schlie\u00DFen", tabIndex: -1, "data-testid": "notiz-tab-zu", onClick: () => onSchliesse(id), children: _jsx(Zeichen, { name: "zu", groesse: 14 }) })] }, id));
                }) }), (status || aktionen) && (_jsxs("div", { className: "tab-rand-aktionen", children: [status, aktionen] }))] }));
}
