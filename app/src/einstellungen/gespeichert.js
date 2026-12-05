import { jsx as _jsx } from "react/jsx-runtime";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
const uhrText = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const LEER = { zeit: () => null, zuletzt: null, melde: () => { } };
const Kontext = createContext(LEER);
export function GespeichertRahmen({ children }) {
    const [zeiten, setZeiten] = useState({});
    const [zuletzt, setZuletzt] = useState(null);
    const melde = useCallback((zeile) => {
        const t = uhrText(new Date());
        setZeiten((z) => ({ ...z, [zeile]: t }));
        setZuletzt(t);
    }, []);
    const wert = useMemo(() => ({ zeit: (z) => zeiten[z] ?? null, zuletzt, melde }), [zeiten, zuletzt, melde]);
    return _jsx(Kontext.Provider, { value: wert, children: children });
}
export const useGespeichert = () => useContext(Kontext);
/** The word at the row; nothing until the row was stored. */
export function GespeichertMarke({ zeile }) {
    const t = useGespeichert().zeit(zeile);
    return t ? _jsx("span", { className: "gespeichert-marke bestaetigt", children: `Gespeichert ${t}` }, t) : null;
}
/** The head of the page: what happens to changes, then when the last one was stored. */
export function GespeichertKopf() {
    const { zuletzt } = useGespeichert();
    return (_jsx("p", { className: zuletzt ? "gespeichert-kopf gespeichert-marke" : "gespeichert-kopf", role: "status", "aria-live": "polite", "data-testid": "gespeichert-kopf", children: zuletzt ? `Gespeichert ${zuletzt}` : "Änderungen werden sofort gespeichert" }));
}
