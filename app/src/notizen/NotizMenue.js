import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { ablageVon, baue, ziele } from "./baum";
import { useNotizBestand } from "./bestand";
import { Zeichen } from "./Zeichen";
/**
 * The three dots in the tab row: the rare actions of the open note, so the row itself stays
 * quiet (entwuerfe/gesamt, Notizen). Arrow keys walk the items, Esc closes and returns the focus.
 */
export function NotizMenue(props) {
    const { konflikt, quelltext, onQuelltext, lesen, onLesen, onUmbenennen, onVerschieben, onSuche, onAlle, onLoeschen } = props;
    const [offen, setOffen] = useState(false);
    const huelle = useRef(null);
    const knopf = useRef(null);
    useEffect(() => {
        if (!offen)
            return;
        const punkte = () => Array.from(huelle.current?.querySelectorAll('[role^="menuitem"]:not([disabled])') ?? []);
        punkte()[0]?.focus();
        function onTaste(e) {
            if (e.key === "Escape") {
                e.preventDefault();
                setOffen(false);
                knopf.current?.focus();
            }
            else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                const p = punkte();
                if (p.length === 0)
                    return;
                e.preventDefault();
                const i = p.indexOf(document.activeElement);
                p[(i + (e.key === "ArrowDown" ? 1 : -1) + p.length) % p.length]?.focus();
            }
        }
        function onKlick(e) {
            if (!huelle.current?.contains(e.target))
                setOffen(false);
        }
        document.addEventListener("keydown", onTaste);
        document.addEventListener("mousedown", onKlick);
        return () => {
            document.removeEventListener("keydown", onTaste);
            document.removeEventListener("mousedown", onKlick);
        };
    }, [offen]);
    /** Closes first: what the item does may move the focus (the title field). */
    const tu = (f) => () => {
        setOffen(false);
        f();
    };
    return (_jsxs("div", { className: "notiz-mehr-behaelter", ref: huelle, children: [_jsx("button", { ref: knopf, type: "button", className: "notiz-mehr-knopf", "aria-label": "Mehr zu dieser Notiz", "aria-haspopup": "menu", "aria-expanded": offen, "data-testid": "notiz-mehr", title: "Mehr", onClick: () => setOffen((o) => !o), children: _jsx(Zeichen, { name: "mehr", groesse: 20 }) }), _jsxs("div", { className: "notiz-mehr-menue", role: "menu", "aria-label": "Mehr zu dieser Notiz", hidden: !offen, children: [_jsx("button", { type: "button", role: "menuitem", className: "notiz-menue-punkt", onClick: tu(onUmbenennen), children: "Umbenennen" }), _jsx("button", { type: "button", role: "menuitem", className: "notiz-menue-punkt", onClick: tu(onVerschieben), children: "Verschieben \u2026" }), _jsxs("button", { type: "button", role: "menuitem", className: "notiz-menue-punkt", onClick: tu(onSuche), children: ["Notiz suchen ", _jsx("kbd", { children: "Strg O" })] }), _jsx("button", { type: "button", role: "menuitemcheckbox", "aria-checked": quelltext, className: "notiz-menue-punkt", "data-testid": "notiz-quelltext", onClick: tu(() => onQuelltext(!quelltext)), children: quelltext ? "Wieder als fertige Seite zeigen" : "Ganzen Quelltext zeigen" }), _jsxs("button", { type: "button", role: "menuitemcheckbox", "aria-checked": lesen, className: "notiz-menue-punkt", "data-testid": "notiz-lesen", onClick: tu(() => onLesen(!lesen)), children: [lesen ? "Zurück zum Schreiben" : "Lesen", " ", lesen && _jsx("kbd", { children: "Esc" })] }), _jsx("button", { type: "button", role: "menuitem", className: "notiz-menue-punkt", onClick: tu(onAlle), children: "Alle Notizen" }), _jsx("div", { className: "notiz-menue-trenner" }), _jsx("button", { type: "button", role: "menuitem", className: "notiz-menue-punkt gefahr", "data-testid": "notiz-loeschen", disabled: konflikt, title: "Die Datei wandert in den Papierkorb des Vaults.", onClick: tu(onLoeschen), children: "L\u00F6schen" })] })] }));
}
/**
 * Where the note goes, under its title. Nothing moves on choosing: arrow keys change a select at
 * once, so only the button moves the note.
 */
export function NotizVerschieben({ id, onVerschieben, onAbbrechen, }) {
    const { liste, faecher } = useNotizBestand();
    const [wahl, setWahl] = useState(null);
    // The same folders the tree offers, without the one the note is in.
    const hier = liste?.notizen.find((n) => n.id === id);
    const moegliche = useMemo(() => (liste ? ziele(baue(liste, faecher)) : []), [liste, faecher]);
    const orte = hier ? moegliche.filter((o) => o.pfad !== ablageVon(hier.pfad)) : moegliche;
    const ziel = orte.find((o) => o.pfad === wahl);
    return (_jsxs("form", { className: "notiz-verschieben klein", "data-testid": "notiz-verschieben", onSubmit: (e) => {
            e.preventDefault();
            if (ziel)
                onVerschieben(ziel.pfad, ziel.titel);
        }, onKeyDown: (e) => {
            if (e.key === "Escape") {
                e.preventDefault();
                onAbbrechen();
            }
        }, children: [_jsxs("label", { children: [_jsx("span", { children: "Verschieben nach" }), _jsxs("select", { autoFocus: true, "aria-label": "Verschieben nach", value: wahl === null ? "" : `ziel:${wahl}`, onChange: (e) => setWahl(e.target.value ? e.target.value.slice("ziel:".length) : null), children: [_jsx("option", { value: "", children: "Ordner w\u00E4hlen" }), orte.map((o) => (_jsx("option", { value: `ziel:${o.pfad}`, children: o.titel }, o.pfad)))] })] }), _jsx("button", { type: "submit", disabled: !ziel, children: "Verschieben" }), _jsx("button", { type: "button", onClick: onAbbrechen, children: "Abbrechen" })] }));
}
