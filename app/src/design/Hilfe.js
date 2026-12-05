import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, } from "react";
import { SymbolBild } from "./SymbolBild";
/** A pointer only passing over must not make the page flicker. */
const OEFFNEN_MS = 120;
/** Long enough to move the pointer onto the text and read it. */
const SCHLIESSEN_MS = 180;
const RAND = 8;
const ABSTAND = 4;
/** Where the text stands: below the marker, above it near the bottom edge, inside the window. */
export function hilfeLage(zeichen, text, fenster) {
    const left = Math.max(RAND, Math.min(zeichen.left, fenster.breite - text.width - RAND));
    const unten = zeichen.bottom + ABSTAND;
    const top = unten + text.height + RAND <= fenster.hoehe ? unten : zeichen.top - text.height - ABSTAND;
    return { left, top: Math.max(RAND, top) };
}
/** Focus by keyboard opens the text; focus by a click must not, the click decides there. */
function perTastatur(el) {
    try {
        return el.matches(":focus-visible");
    }
    catch {
        return false;
    }
}
/**
 * Explanatory text that waits until it is asked for, so pages stay calm. It shows on hover, on
 * keyboard focus and on a tap (touch has no hover); Esc or a tap elsewhere closes it. The text
 * stays in the document while closed: screen readers get it as the marker's description.
 * Warnings, errors, status and next steps do not belong in here, they stay on the page.
 */
export function Hilfe({ name, frage, text, children }) {
    const [ueber, setUeber] = useState(false);
    const [fokus, setFokus] = useState(false);
    const [fest, setFest] = useState(false);
    const [lage, setLage] = useState(undefined);
    const id = useId();
    const huelle = useRef(null);
    const zeichen = useRef(null);
    const feld = useRef(null);
    const timer = useRef(undefined);
    const offen = ueber || fokus || fest;
    const lege = useCallback(() => {
        const z = zeichen.current?.getBoundingClientRect();
        const t = feld.current?.getBoundingClientRect();
        if (z && t)
            setLage(hilfeLage(z, t, { breite: window.innerWidth, hoehe: window.innerHeight }));
    }, []);
    useLayoutEffect(() => {
        if (!offen)
            return;
        lege();
        // Capture: scrolling happens in the view's own container, not on the window.
        window.addEventListener("scroll", lege, true);
        window.addEventListener("resize", lege);
        return () => {
            window.removeEventListener("scroll", lege, true);
            window.removeEventListener("resize", lege);
        };
    }, [offen, lege]);
    useEffect(() => {
        if (!fest)
            return;
        function daneben(e) {
            if (!huelle.current?.contains(e.target))
                setFest(false);
        }
        document.addEventListener("pointerdown", daneben);
        return () => document.removeEventListener("pointerdown", daneben);
    }, [fest]);
    useEffect(() => () => window.clearTimeout(timer.current), []);
    function nachher(ms, wert) {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setUeber(wert), ms);
    }
    function schliesse() {
        window.clearTimeout(timer.current);
        setUeber(false);
        setFokus(false);
        setFest(false);
    }
    function onKeyDown(e) {
        if (e.key !== "Escape" || !offen)
            return;
        // Esc closes only this: in a lesson or a mock exam it must not also leave the view.
        e.preventDefault();
        e.stopPropagation();
        schliesse();
    }
    const zeiger = (e) => e.pointerType !== "touch";
    return (_jsxs("span", { className: "hilfe", ref: huelle, onPointerEnter: (e) => zeiger(e) && nachher(OEFFNEN_MS, true), onPointerLeave: (e) => zeiger(e) && nachher(SCHLIESSEN_MS, false), children: [children, _jsx("button", { type: "button", className: "hilfe-zeichen", ref: zeichen, "aria-label": frage ?? `Erklärung zu „${name}“`, "aria-describedby": id, "aria-expanded": offen, onClick: () => setFest((f) => !f), onFocus: (e) => setFokus(perTastatur(e.currentTarget)), onBlur: () => {
                    // Moving on with the keyboard must not leave a tapped text behind.
                    setFokus(false);
                    setFest(false);
                }, onKeyDown: onKeyDown, children: _jsx(SymbolBild, { name: "info", groesse: 16 }) }), _jsx("span", { id: id, role: "tooltip", className: "hilfe-text", ref: feld, hidden: !offen, style: lage, children: text })] }));
}
