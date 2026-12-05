import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import "../ansichten/blatt.css";
/**
 * A sorted copy. `wert` gives the sort key; `null` (no date, unknown status) always goes last,
 * whichever direction. Equal keys keep their order, so the core's order stays the tie-breaker.
 */
export function sortiert(liste, wert, ab) {
    return [...liste].sort((a, b) => {
        const x = wert(a);
        const y = wert(b);
        if (x === null || y === null)
            return x === y ? 0 : x === null ? 1 : -1;
        return ab ? y - x : x - y;
    });
}
/** Position of `status` in the known order, `null` for an unknown one. */
export function rang(reihenfolge, status) {
    const i = reihenfolge.indexOf(status);
    return i < 0 ? null : i;
}
/** An ISO date as a number to sort by, `null` when missing or unreadable. */
export function zeitwert(iso) {
    if (!iso)
        return null;
    const t = Date.parse(iso);
    return Number.isNaN(t) ? null : t;
}
/** A header that sorts by its column; a second click turns the direction. A first click on
 * `datum` starts with the newest, on any other column with the start of its order. */
export function SortKopf({ spalte, sortierung, onSortiere, children }) {
    const aktiv = sortierung.spalte === spalte;
    return (_jsx("th", { scope: "col", "aria-sort": aktiv ? (sortierung.ab ? "descending" : "ascending") : "none", children: _jsxs("button", { type: "button", className: "sort-knopf", onClick: () => onSortiere({ spalte, ab: aktiv ? !sortierung.ab : spalte === "datum" }), children: [children, _jsx("span", { "aria-hidden": "true", children: aktiv ? (sortierung.ab ? " ↓" : " ↑") : "" })] }) }));
}
