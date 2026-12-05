import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Formeltext } from "../markdown/Formeltext";
import { useZielOeffnen, zielKnopf, zielName } from "../steuerung/ziel";
/**
 * What is next in this subject, in one line. The core picks it from the logs and gives one reason;
 * every other way through the subject stays free. Targets within the subject stay in the view.
 */
export function JetztZeile({ schritt, onImFach, }) {
    const { oeffne, fehler } = useZielOeffnen();
    if (!schritt)
        return null;
    const { ziel, grund } = schritt;
    return (_jsxs("div", { className: "jetzt-zeile", "data-testid": "jetzt", children: [_jsx("button", { className: "primaer", "data-testid": "jetzt-knopf", onClick: () => (ziel.art === "blatt" || ziel.art === "probe" ? onImFach(ziel) : void oeffne(ziel)), children: zielKnopf(ziel) }), _jsxs("span", { className: "jetzt-text", children: [zielName(ziel) && (_jsx("span", { className: "jetzt-name", children: _jsx(Formeltext, { text: zielName(ziel) ?? "" }) })), grund && _jsx("span", { className: "klein gedaempft", children: grund })] }), fehler && (_jsx("span", { className: "fehler klein", role: "alert", children: fehler }))] }));
}
