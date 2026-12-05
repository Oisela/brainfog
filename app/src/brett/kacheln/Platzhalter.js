import { jsx as _jsx } from "react/jsx-runtime";
/**
 * What a tile of 0.6 shows until its own piece draws it (F1): a box with its name, at its place,
 * so the board, the camera and connections already work with it.
 */
export function Platzhalter({ id, art, name, style }) {
    return (_jsx("div", { className: `brett-el brett-kasten brett-kachel-${art}`, "data-id": id, style: style, children: _jsx("span", { className: "brett-kasten-titel", children: name }) }));
}
