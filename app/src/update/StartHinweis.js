import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from "react";
import UpdateBereich from "./UpdateBereich";
import { befundQuittieren, useStartBericht } from "./sicherheit";
import "./UpdateBereich.css";
const GEZEIGT = 5;
/**
 * Shown when the first start of a new version found a vault that does not open, or errors of
 * `lern pruefe` that the version before did not have (S2). Brings both ways back with it.
 */
export default function StartHinweis() {
    const bericht = useStartBericht();
    const [spaeter, setSpaeter] = useState(false);
    const [fehler, setFehler] = useState(null);
    const befund = bericht?.befund;
    if (!befund || spaeter)
        return null;
    const quittieren = () => void befundQuittieren().catch((e) => setFehler(String(e)));
    const n = befund.neue_fehler.length;
    return (_jsxs("section", { className: "start-hinweis", role: "alert", "aria-labelledby": "start-hinweis-titel", "data-testid": "start-hinweis", children: [_jsxs("h2", { id: "start-hinweis-titel", children: ["Nach dem Update auf v", befund.version, " stimmt etwas nicht"] }), befund.vault_fehler !== null ? (_jsxs("p", { children: ["Der Vault l\u00E4sst sich nicht \u00F6ffnen: ", _jsx("span", { className: "mono", children: befund.vault_fehler })] })) : (_jsxs(_Fragment, { children: [_jsxs("p", { children: ["Die Pr\u00FCfung (", _jsx("span", { className: "mono", children: "lern pruefe" }), ") meldet ", n === 1 ? "einen neuen Fehler" : `${n} neue Fehler`, ", die es vor dem Update nicht gab:"] }), _jsxs("ul", { children: [befund.neue_fehler.slice(0, GEZEIGT).map((f) => (_jsx("li", { className: "mono", children: f }, f))), n > GEZEIGT && _jsxs("li", { children: ["\u2026 und ", n - GEZEIGT, " weitere"] })] })] })), _jsx("p", { children: "Du kannst zur vorigen Version zur\u00FCck oder den Vault-Stand von vor dem Update zur\u00FCckholen. Beides fragt vorher nach." }), _jsx(UpdateBereich, {}), fehler && _jsx("p", { className: "fehler", children: fehler }), _jsxs("div", { className: "ub-knoepfe", children: [_jsx("button", { type: "button", onClick: () => setSpaeter(true), children: "Sp\u00E4ter" }), _jsx("button", { type: "button", onClick: quittieren, children: "Passt so, nicht mehr zeigen" })] })] }));
}
