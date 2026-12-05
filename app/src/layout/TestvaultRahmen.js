import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { VariantenLeiste } from "../dev/Variante";
export const TESTVAULT_TAG_KEY = "testvault.tag";
export const TESTVAULT_TAG_EVENT = "testvault:tag";
function oeffneTag(art) {
    try {
        sessionStorage.setItem(TESTVAULT_TAG_KEY, art);
    }
    catch {
        // Private mode / tests without sessionStorage.
    }
    window.dispatchEvent(new Event(TESTVAULT_TAG_EVENT));
}
// A test vault (vault.json `test: true`, written by `lern testvault`) must never be taken for the
// real one: a stripe above every view says so. Real vaults get the children unchanged.
export function TestvaultRahmen({ test, children }) {
    if (!test)
        return _jsx(_Fragment, { children: children });
    return (_jsxs("div", { className: "testvault-rahmen", children: [_jsxs("div", { className: "testvault-streifen", children: [_jsx("span", { role: "note", children: "Test-Vault \u2013 hier wird nichts Echtes gespeichert" }), _jsx(VariantenLeiste, {}), _jsx("button", { type: "button", className: "varianten-knopf testvault-neustart", onClick: () => oeffneTag("checkin"), title: "Morgen-Check-in im Test-Vault \u00F6ffnen", children: "Check-in" }), _jsx("button", { type: "button", className: "varianten-knopf testvault-neustart", onClick: () => oeffneTag("checkout"), title: "Abend-Check-out im Test-Vault \u00F6ffnen", children: "Check-out" }), _jsx("button", { type: "button", className: "varianten-knopf testvault-neustart", onClick: () => location.reload(), title: "App im Test-Vault neu laden (inkl. Start-Animation)", children: "\u21BB Neu starten" })] }), children] }));
}
