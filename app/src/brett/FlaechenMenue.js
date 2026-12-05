import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { SymbolBild } from "../design/SymbolBild";
import "./flaeche.css";
/** At most this many hits stand in the list; typing narrows it. */
const HOECHSTENS = 30;
export function FlaechenMenue({ links, oben, inhalt, zu }) {
    const huelle = useRef(null);
    useEffect(() => {
        const daneben = (e) => {
            if (!huelle.current?.contains(e.target))
                zu();
        };
        document.addEventListener("pointerdown", daneben, true);
        return () => document.removeEventListener("pointerdown", daneben, true);
    }, [zu]);
    // Only when it opens or turns into a search: a new state of the board must not move the focus.
    useEffect(() => {
        if (inhalt.art === "zeilen")
            huelle.current?.querySelector('[role^="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
    }, [inhalt.art]);
    const taste = (e) => {
        // The board's own keys (arrows pan, Delete removes) stay out while the menu is open.
        e.stopPropagation();
        if (e.key === "Escape") {
            e.preventDefault();
            return zu();
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp")
            return;
        const p = [...(huelle.current?.querySelectorAll('[role^="menuitem"]:not([disabled]), [role="option"]') ?? [])];
        if (!p.length)
            return;
        e.preventDefault();
        const i = p.indexOf(document.activeElement);
        p[(i + (e.key === "ArrowDown" ? 1 : -1) + p.length) % p.length]?.focus();
    };
    const halt = (e) => e.stopPropagation();
    return (_jsx("div", { ref: huelle, className: "flaechen-menue", style: { left: links, top: oben }, onKeyDown: taste, onPointerDown: halt, onClick: halt, onDoubleClick: halt, onContextMenu: (e) => {
            e.preventDefault();
            e.stopPropagation();
        }, children: inhalt.art === "zeilen" ? (_jsx("div", { role: "menu", "aria-label": "Whiteboard", children: inhalt.gruppen.map((g, i) => [
                i > 0 && _jsx("div", { role: "separator", className: "flaechen-menue-trenner" }, `${g.name}-trenner`),
                _jsx("div", { role: "group", "aria-label": g.name, children: g.zeilen.map((z) => (_jsxs("button", { type: "button", role: z.haken === undefined ? "menuitem" : "menuitemcheckbox", "aria-checked": z.haken, className: "flaechen-menue-zeile", disabled: z.aus, title: z.titel, onClick: () => {
                            zu();
                            z.tu();
                        }, children: [_jsx(SymbolBild, { name: z.symbol }), _jsx("span", { children: z.name }), z.haken && _jsx(SymbolBild, { name: "haken" })] }, z.name))) }, g.name),
            ]) })) : (_jsx(Suche, { name: inhalt.name, treffer: inhalt.treffer, zu: zu }, inhalt.name)) }));
}
function Suche({ name, treffer, zu }) {
    const [alle, setAlle] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [text, setText] = useState("");
    // Read once when the search opens; the parent hands a new function with every render.
    const laden = useRef(treffer);
    useEffect(() => {
        let aus = false;
        laden.current().then((t) => aus || setAlle(t), (f) => aus || setFehler(String(f)));
        return () => {
            aus = true;
        };
    }, []);
    const worte = text.toLowerCase().split(/\s+/).filter(Boolean);
    const passend = (alle ?? []).filter((t) => worte.every((w) => t.pfad.toLowerCase().includes(w))).slice(0, HOECHSTENS);
    const nimm = (t) => {
        zu();
        t.waehle();
    };
    return (_jsxs("div", { className: "flaechen-suche", children: [_jsx("input", { autoFocus: true, "aria-label": name, placeholder: "Suchen \u2026", value: text, onChange: (e) => setText(e.currentTarget.value), onKeyDown: (e) => {
                    if (e.key === "Enter" && passend[0]) {
                        e.preventDefault();
                        nimm(passend[0]);
                    }
                } }), fehler ? (_jsx("p", { role: "alert", children: fehler })) : !alle ? (_jsx("p", { className: "gedaempft", children: "L\u00E4dt \u2026" })) : passend.length === 0 ? (_jsx("p", { className: "gedaempft", children: "Nichts gefunden." })) : (_jsx("div", { role: "listbox", "aria-label": name, children: passend.map((t) => (_jsx("button", { type: "button", role: "option", "aria-selected": false, className: "flaechen-menue-zeile", title: t.pfad, onClick: () => nimm(t), children: _jsx("span", { children: t.name }) }, t.pfad))) }))] }));
}
