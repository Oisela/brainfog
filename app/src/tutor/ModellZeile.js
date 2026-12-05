import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { AUFWAND_TEXT } from "./gefuehrt/aufwand";
/**
 * One small muted list item under an answer: the model the connection reported (MA1), not the one chosen,
 * and a short note when they differ. The compare is made in the core (`lern_core::modellmeldung`).
 */
export function ModellZeile({ meldung }) {
    if (!meldung)
        return null;
    // The live mode sends no effort: nothing to show then.
    const aufwand = meldung.aufwand ? (AUFWAND_TEXT[meldung.aufwand] ?? meldung.aufwand) : "";
    return (_jsxs("li", { className: "tutor-modell klein gedaempft", "data-testid": "modell-zeile", children: [_jsx("span", { className: "mono", children: meldung.gemeldet ?? "Modell unbekannt" }), aufwand && ` · Aufwand ${aufwand.toLowerCase()} (gesendet)`, meldung.weicht_ab && (_jsx("span", { role: "status", children: ` · Gewählt war ${meldung.gewaehlt}, geantwortet hat ${meldung.gemeldet}.` }))] }));
}
