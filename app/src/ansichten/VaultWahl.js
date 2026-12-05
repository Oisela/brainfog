import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Logo } from "../design/Logo";
import StartHinweis from "../update/StartHinweis";
export function VaultWahl({ fehler, onWaehle }) {
    return (_jsxs("main", { className: "start", children: [_jsx("h1", { children: _jsx(Logo, {}) }), _jsxs("section", { className: "karte stapel", children: [_jsx("p", { children: "W\u00E4hle den Ordner deines Vaults." }), _jsx("button", { className: "primaer", onClick: onWaehle, autoFocus: true, children: "Vault \u00F6ffnen" })] }), fehler && _jsx("p", { className: "fehler", children: fehler }), _jsx(StartHinweis, {})] }));
}
