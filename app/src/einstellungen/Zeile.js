import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/** One settings row: name on the left, the control on the right, description below name. */
export function Zeile({ name, hilfe, children }) {
    return (_jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: name }), hilfe && _jsx("span", { className: "einstellung-beschreibung", children: hilfe })] }), _jsx("div", { className: "einstellung-wert", children: children })] }));
}
