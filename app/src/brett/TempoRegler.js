import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useSyncExternalStore } from "react";
import { tempo, TEMPO } from "./tempo";
/** The tempo of the whiteboard, from half to double (entwuerfe/v0.6/formeln). */
export function TempoRegler() {
    const wert = useSyncExternalStore(tempo.abonniere, tempo.wert);
    return (_jsxs("label", { className: "tempo-regler gedaempft", children: ["Tempo", _jsx("input", { type: "range", min: TEMPO.min, max: TEMPO.max, step: TEMPO.schritt, value: wert, onChange: (e) => tempo.setze(Number(e.target.value)) }), _jsxs("output", { children: [String(wert).replace(".", ","), "\u00D7"] })] }));
}
