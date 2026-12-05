import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { invoke } from "@tauri-apps/api/core";
import { useContext, useEffect, useRef, useState } from "react";
import { BrettKontext } from "../karten";
import { zeigeBlockQuelle } from "../pdf-leiste";
const MARKEN = [
    ["auswendig", "auswendig"],
    ["formelblatt", "Formelblatt"],
    ["hergeleitet", "hergeleitet"],
];
const punkteIn = (el) => [...(el?.querySelectorAll('[role="menuitemradio"]') ?? [])];
/**
 * Where a formula comes from and its mark (0.8, A3), as one small dot at the line (0.8.9, R4:
 * buttons under every line got in the way of learning). A click opens the place in the script, if
 * there is one, and a small menu at the dot: the place (or "hier hergeleitet") and the mark,
 * changed through the core (`brett_marke`, written to the log). Arrow keys walk the menu, Esc
 * closes it and returns the focus. `zeile`: the line of a `rechnung`. Nothing for a formula
 * written before 0.8.
 */
export function Herkunft({ kachel, zeile, herkunft, marke }) {
    const brett = useContext(BrettKontext);
    // His click shows at once; any mark the board brings afterwards counts, whoever set it.
    const [klick, setKlick] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [offen, setOffen] = useState(false);
    const huelle = useRef(null);
    const knopf = useRef(null);
    useEffect(() => setKlick(null), [marke]);
    const jetzt = klick ?? marke;
    useEffect(() => {
        if (!offen)
            return;
        const p = punkteIn(huelle.current);
        (p.find((b) => b.getAttribute("aria-checked") === "true") ?? p[0])?.focus();
        // Capture: the whiteboard may stop a press on its plane before it gets here.
        const draussen = (e) => !huelle.current?.contains(e.target) && setOffen(false);
        document.addEventListener("pointerdown", draussen, true);
        return () => document.removeEventListener("pointerdown", draussen, true);
    }, [offen]);
    if (!herkunft && !marke)
        return null;
    function zu() {
        setOffen(false);
        knopf.current?.focus();
    }
    async function setze(neu) {
        zu();
        if (!brett || neu === jetzt)
            return;
        setKlick(neu);
        setFehler(null);
        try {
            await invoke("brett_marke", { id: brett.id, kachel, zeile, marke: neu });
        }
        catch (e) {
            setKlick(null);
            setFehler(String(e));
        }
    }
    function taste(e) {
        // The keys are the dot's, not the whiteboard's ("Weiter", moving a tile).
        e.stopPropagation();
        if (!offen)
            return;
        if (e.key === "Escape") {
            e.preventDefault();
            zu();
        }
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const p = punkteIn(huelle.current);
            const i = p.indexOf(document.activeElement);
            p[(i + (e.key === "ArrowDown" ? 1 : -1) + p.length) % p.length]?.focus();
        }
    }
    const quelle = typeof herkunft === "object" ? herkunft : null;
    const stelle = quelle ? `Skriptum${quelle.seite ? ` S. ${quelle.seite}` : ""}${quelle.abschnitt ? `, ${quelle.abschnitt}` : ""}` : herkunft ? "hier hergeleitet" : null;
    const name = MARKEN.find(([m]) => m === jetzt)?.[1];
    const titel = [stelle && `Herkunft: ${stelle}`, name && `Marke: ${name}`].filter(Boolean).join(". ");
    return (
    // The click is the dot's, not the start of a pan or a tap on the formula.
    _jsxs("span", { className: "brett-herkunft", ref: huelle, onPointerDown: (e) => e.stopPropagation(), onKeyDown: taste, children: [_jsx("button", { ref: knopf, type: "button", className: "brett-herkunft-punkt", "aria-label": titel, title: titel, "aria-haspopup": "menu", "aria-expanded": offen, onClick: () => {
                    if (!offen && quelle && (quelle.datei || quelle.pdf))
                        void zeigeBlockQuelle(quelle);
                    setOffen(!offen);
                } }), offen && (_jsxs("span", { className: "brett-herkunft-menue", role: "menu", "aria-label": "Marke", children: [stelle && (_jsx("span", { className: "brett-herkunft-stelle", "aria-hidden": "true", children: stelle })), MARKEN.map(([m, n]) => (_jsx("button", { type: "button", role: "menuitemradio", "aria-checked": jetzt === m, disabled: !brett, onClick: () => void setze(m), children: n }, m)))] })), fehler && _jsx("span", { role: "alert", children: fehler })] }));
}
