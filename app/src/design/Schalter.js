import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * An on/off setting as a real switch: a track with a knob, the label beside it. The state is in
 * the knob position (readable without color) and in `aria-checked` for screen readers, so the
 * label never needs a trailing "ja/nein" that changes its width.
 */
export function Schalter({ an, onWechsel, disabled, children }) {
    return (_jsxs("button", { type: "button", role: "switch", "aria-checked": an, className: "schalter", disabled: disabled, onClick: () => onWechsel(!an), children: [_jsx("span", { className: "schalter-bahn", "aria-hidden": "true", children: _jsx("span", { className: "schalter-knopf" }) }), _jsx("span", { className: "schalter-text", children: children })] }));
}
