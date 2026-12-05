import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { Markdown } from "../markdown/Markdown";
import { FeldDiktat } from "../sprache/DiktatKnopf";
/** Strg+Enter sends once; a held key repeats and would send the same attempt again. */
export function istAbschicken(e) {
    return e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.repeat;
}
/**
 * The one thinking field (docs/PLAN.md §4): text with a live preview of `$…$`, Strg+Enter
 * sends. The preview only appears when the text contains a formula, so plain answers stay calm.
 */
export function Denkfeld({ titel, wert, onWert, onAbschicken, onFokus, feldRef, sicherheit, onSicherheit, deaktiviert = false, platzhalter, knopf, enterSendet = false, gesendet = false, bewahrt = false, }) {
    const [sicherheitAn, setSicherheitAn] = useState(false);
    const eigenesFeld = useRef(null);
    const feld = feldRef ?? eigenesFeld;
    // React fires no blur when a focused field unmounts (e.g. after a right answer); the
    // help clock must still learn that the field is gone.
    const fokussiert = useRef(false);
    const onFokusRef = useRef(onFokus);
    onFokusRef.current = onFokus;
    useEffect(() => () => {
        if (fokussiert.current)
            onFokusRef.current?.(false);
    }, []);
    function onKeyDown(e) {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            if (!deaktiviert && istAbschicken(e))
                onAbschicken();
        }
        else if (enterSendet && e.key === "Enter" && !e.shiftKey && !e.repeat) {
            e.preventDefault();
            if (!deaktiviert && wert.trim() !== "")
                onAbschicken();
        }
    }
    const taste = enterSendet ? "Enter" : "Strg+Enter";
    return (_jsxs("div", { className: "denkfeld", children: [_jsxs("label", { className: "denkfeld-titel gedaempft", children: [titel, " ", _jsx("kbd", { children: taste })] }), _jsx("textarea", { ref: feld, className: "denkfeld-eingabe", "data-testid": "denkfeld", "data-gesendet": gesendet ? "" : undefined, "data-bewahrt": bewahrt ? "" : undefined, value: wert, rows: 3, disabled: deaktiviert, placeholder: platzhalter, spellCheck: false, onChange: (e) => onWert(e.target.value), onKeyDown: onKeyDown, onFocus: () => {
                    fokussiert.current = true;
                    onFokus?.(true);
                }, onBlur: () => {
                    fokussiert.current = false;
                    onFokus?.(false);
                } }), _jsx("div", { className: "denkfeld-diktat", children: _jsx(FeldDiktat, { feld: feld, wert: wert, onWert: onWert, deaktiviert: deaktiviert }) }), wert.includes("$") && (_jsx("div", { className: "denkfeld-vorschau", "aria-label": "Vorschau", children: _jsx(Markdown, { text: wert }) })), onSicherheit && (_jsxs("label", { className: "denkfeld-sicherheit gedaempft", children: ["Sicherheit", _jsx("input", { type: "range", min: 0, max: 100, step: 10, value: sicherheit ?? 50, "data-gesetzt": sicherheitAn && sicherheit != null ? "1" : "0", onChange: (e) => {
                            setSicherheitAn(true);
                            onSicherheit(Number(e.target.value));
                        } }), _jsx("span", { className: "denkfeld-sicherheit-wert", children: sicherheit == null ? "optional" : `${sicherheit} %` })] })), knopf && (_jsxs("button", { className: "primaer denkfeld-knopf", disabled: deaktiviert || wert.trim() === "", onClick: onAbschicken, children: [knopf, " ", _jsx("kbd", { children: taste })] }))] }));
}
