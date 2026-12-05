import { jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
const voll = new Map();
/**
 * Puts a part into a slot, lower `rang` first. A piece does this once, at the top level of a file of
 * its own named `*.platz.tsx`: `main.tsx` loads every such file before the first render, so no
 * shared file needs a line for it. Gives back how to take the part out again (tests).
 */
export function fuelle(platz, Bauteil, rang = 0) {
    const teil = { Bauteil: Bauteil, rang };
    voll.set(platz, [...(voll.get(platz) ?? []), teil].sort((a, b) => a.rang - b.rang));
    return () => void voll.set(platz, (voll.get(platz) ?? []).filter((t) => t !== teil));
}
export const gefuellt = (platz) => !!voll.get(platz)?.length;
/** Everything that fills the slot, in order; nothing while it is empty. */
export function Steckplatz({ platz, ...mit }) {
    return (_jsx(_Fragment, { children: (voll.get(platz) ?? []).map(({ Bauteil: B }, i) => (_jsx(B, { ...mit }, i))) }));
}
