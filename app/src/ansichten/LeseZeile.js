import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { abschnittAbhaken, abschnittOeffnen, weiterlesen } from "../api";
import { SymbolBild } from "../design/SymbolBild";
import { useNavigation } from "../layout/navigation";
import { Formeltext } from "../markdown/Formeltext";
import { useVault } from "../vault";
import { artSymbol, umfangText } from "./leseplan-darstellung";
import "./leseplan.css";
/**
 * The section that is next, as one line on "Heute". Nothing without a plan or with everything
 * read: there is no date and no duty here.
 */
export function LeseZeile() {
    const { vault } = useVault();
    const { oeffneFach } = useNavigation();
    const [w, setW] = useState(null);
    // The last tick, so a slip of the hand can be taken back right here.
    const [zuletzt, setZuletzt] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    const lade = useCallback(async () => {
        // A convenience: if it cannot be read, "Heute" still works.
        setW(await weiterlesen().catch(() => null));
    }, []);
    useEffect(() => {
        let aktuell = true;
        weiterlesen().then((x) => aktuell && setW(x), () => { });
        return () => {
            aktuell = false;
        };
    }, [vault.root]);
    // One at a time: the line changes after a tick, and a second click must not hit the next section.
    async function haken(fach, nr, gelesen) {
        if (laeuft)
            return;
        setLaeuft(true);
        try {
            await abschnittAbhaken(fach, nr, gelesen);
            setZuletzt(gelesen ? { fach, nr } : null);
            setFehler(null);
            await lade();
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    async function oeffne(fach, nr) {
        try {
            await abschnittOeffnen(fach, nr);
            setFehler(null);
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    if (!w && !zuletzt)
        return null;
    const a = w?.abschnitt;
    const umfang = a ? umfangText(a) : "";
    return (_jsxs("div", { className: "lese-zeile klein", "data-testid": "lese-zeile", children: [w && a && (_jsxs(_Fragment, { children: [_jsxs("span", { className: "lese-text", children: [_jsx(SymbolBild, { name: artSymbol(a), groesse: 16 }), _jsx("button", { className: "verweis", title: w.fach_titel, onClick: () => oeffneFach({ fach: w.fach, reiter: "lesen" }), children: _jsx(Formeltext, { text: a.titel }) }), a.optional && _jsx("span", { className: "gedaempft", children: "optional" }), umfang && _jsx("span", { className: "gedaempft", children: umfang })] }), _jsxs("span", { className: "lese-knoepfe", children: [a.link && _jsx("button", { onClick: () => void oeffne(w.fach, a.nr), children: "Weiterlesen" }), _jsxs("button", { disabled: laeuft, onClick: () => void haken(w.fach, a.nr, true), children: [_jsx(SymbolBild, { name: "haken", groesse: 14 }), "Gelesen"] })] })] })), zuletzt && (_jsx("button", { className: "verweis lese-zurueck", disabled: laeuft, onClick: () => void haken(zuletzt.fach, zuletzt.nr, false), children: "Zur\u00FCcknehmen" })), fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler }))] }));
}
