import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Fragment, useContext } from "react";
import { Herkunft } from "../formel/Herkunft";
import { FormelSpiel, Rechenzeile, ZeileAntippen } from "../formel/Rechenzeile";
import { BrettKontext, Text } from "../karten";
import { bezug, kennung } from "../stand";
import { UebungSelbst } from "../UebungSelbst";
/** A calculation (0.6, A3): its lines grow downwards, aligned at their sign, set by the formula engine. */
export function RechnungKachel({ el, style }) {
    const spiel = useContext(FormelSpiel);
    const tippe = useContext(ZeileAntippen);
    const stand = useContext(BrettKontext);
    // Only the latest solution tile carries „Rechnen: selbst / nur zeigen“, in its header flow (0.8, F5, point 3).
    const letzteRechnung = stand ? [...stand.elemente].reverse().find((e) => e.art === "rechnung")?.id === el.id : false;
    const schreibt = (i) => spiel?.kachel === el.id && spiel.zeile === i;
    return (_jsxs("div", { className: "brett-el brett-rechnung", "data-id": el.id, 
        // As wide as its widest line, at least `b`: the tutor does not know how wide a formula sets.
        // The note's column only where a line has a note, the same in every line, wide enough for a
        // few words.
        style: { ...style, width: "max-content", minWidth: style.width, "--rz-warum": el.zeilen.some((z) => z.warum) ? "minmax(110px, 220px)" : "0px" }, children: [(el.titel || letzteRechnung) && (_jsxs("div", { className: "brett-rechnung-kopf", children: [el.titel && (_jsx("div", { className: "brett-rechnung-titel", children: _jsx(Text, { text: el.titel }) })), letzteRechnung && stand && _jsx(UebungSelbst, { brett: stand.id })] })), el.zeilen.map((z, i) => (_jsxs(Fragment, { children: [_jsx(Rechenzeile, { nr: i, zeile: z, vorher: el.zeilen[i - 1], spielt: schreibt(i), ort: bezug(el), kennung: kennung(el), titel: i === 0 ? el.titel : undefined, antippen: tippe ? () => tippe(el.id, i) : undefined }, schreibt(i) ? `${i}:${spiel.schritt}` : i), _jsx(Herkunft, { kachel: el.id, zeile: i, herkunft: z.herkunft, marke: z.marke })] }, i)))] }));
}
