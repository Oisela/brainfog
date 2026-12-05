import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { hashFuer } from "../einstellungen/seiten";
import { useMikrofonPegel } from "./pegel";
import "./sprache.css";
/**
 * A small level bar for a microphone that records (MP1): you see that sound arrives. When none
 * comes for about three seconds, a notice says so and leads to the choice of the device.
 */
export function MikrofonPegel({ aktiv = true, lies }) {
    const { pegel, keinTon } = useMikrofonPegel(aktiv, lies);
    if (!aktiv)
        return null;
    const prozent = Math.round(Math.min(1, pegel) * 100);
    return (_jsxs(_Fragment, { children: [_jsx("span", { className: "pegel pegel-klein", role: "meter", "aria-label": "Mikrofonpegel", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": prozent, "data-testid": "mikrofon-pegel", children: _jsx("span", { className: "pegel-fuellung", style: { width: `${prozent}%` } }) }), keinTon && (_jsxs("span", { className: "klein fehler", role: "alert", "data-testid": "kein-ton", children: ["Mikrofon liefert keinen Ton.", " ", _jsx("a", { className: "verweis", href: hashFuer("sprache"), children: "Zur Ger\u00E4tewahl" })] }))] }));
}
