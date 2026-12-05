import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useSyncExternalStore } from "react";
import { plan } from "./lektion";
import { uebungApi, useAnsatz } from "./uebung";
/**
 * "Rechnen: selbst / nur zeigen" in the header of the active solution tile and the covered solution
 * box while the exercise runs (0.7, A8; 0.8, F5, point 3: in flow so it never covers title or margin note).
 * Once only, as in the design: while the question is open the cover carries it (`amKasten`), not the old solution.
 */
export function UebungSelbst({ brett, amKasten = false }) {
    const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
    const offen = !!useAnsatz(brett)?.offen;
    if (s?.ablauf !== "uebung" || s.fertig || offen !== amKasten)
        return null;
    const knoepfe = [
        [true, "selbst", "Ich rechne selbst; er zeigt die Zeile zum Vergleichen"],
        [false, "nur zeigen", "Nur zeigen, was zu rechnen ist; er nennt das Ergebnis gleich"],
    ];
    return (_jsxs("span", { className: "uebung-selbst", role: "group", "aria-label": "Rechnen", onPointerDown: (e) => e.stopPropagation(), children: ["Rechnen", knoepfe.map(([wert, text, titel]) => (_jsx("button", { type: "button", "aria-pressed": s.selbst === wert, title: titel, onClick: () => void uebungApi.selbst(brett, wert).catch(() => { }), children: text }, text)))] }));
}
