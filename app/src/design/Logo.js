import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * The word mark: "Brainfog" with the small warm-white light as the dot of the i (30. 11.:
 * always like this, everywhere in the app). On a small dark plate, since white light does not show
 * on light paper. The i is dotless, so the dot can be the light (design/notizbuch.css).
 */
export function Logo() {
    return (_jsx("span", { className: "logo", role: "img", "aria-label": "Brainfog", children: _jsxs("span", { "aria-hidden": "true", children: ["Bra", _jsx("span", { className: "licht", children: "\u0131" }), "nfog"] }) }));
}
