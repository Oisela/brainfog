import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useNavigation } from "../layout/navigation";
import { Formeltext } from "../markdown/Formeltext";
import { useZielOeffnen, zielKnopf, zielName } from "./ziel";
import "./steuerung.css";
const HAKT_WORT = {
    verstaendnis: "Verständnis",
    fluechtigkeit: "Flüchtigkeit",
    offen: null,
};
function gleich(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}
/**
 * Where it stumbles and what comes next. Everything here comes from the core, and every line is
 * something that happened: no grade, no score, and nothing at all without evidence.
 */
export function WasDran({ lage, ebene = "h2", ruhig, vorher }) {
    const { oeffne, fehler } = useZielOeffnen(vorher);
    const { oeffneKnoten } = useNavigation();
    const Kopf = ebene;
    const weitere = lage.naechstes.filter((e) => !lage.schwaechen.some((s) => gleich(s.ziel, e.ziel)));
    const leer = lage.schwaechen.length === 0 && weitere.length === 0 && lage.muster.length === 0;
    if (leer && lage.ohne_thema.length === 0) {
        return lage.hat_belege ? (_jsx("p", { className: "klein gedaempft", "data-testid": "was-dran-ruhig", children: ruhig })) : null;
    }
    return (_jsxs("div", { className: "was-dran", "data-testid": "was-dran", children: [lage.schwaechen.length > 0 && (_jsxs("section", { "aria-label": "Wo es noch hakt", children: [_jsx(Kopf, { children: "Wo es noch hakt" }), _jsx("ul", { className: "was-dran-liste", children: lage.schwaechen.map((s, i) => {
                            const name = zielName(s.ziel);
                            const art = HAKT_WORT[s.hakt];
                            return (_jsxs("li", { className: "was-dran-zeile", "data-testid": "schwaeche", children: [_jsxs("div", { className: "was-dran-text", children: [_jsxs("p", { className: "was-dran-titel", children: [_jsx(Formeltext, { text: s.titel }), art && _jsx("span", { className: "status status-hilfe", children: art })] }), s.gruende.map((g) => (_jsx("p", { className: "klein gedaempft", children: g }, g))), s.notizen.map((n) => (_jsxs("p", { className: "klein", children: ["Deine Notiz: ", n] }, n))), s.knoten.length > 0 && (_jsxs("p", { className: "klein gedaempft was-dran-knoten", children: ["Vor allem:", " ", s.knoten.map((k, i) => (_jsxs("span", { children: [i > 0 && ", ", _jsx("button", { className: "verweis", onClick: () => oeffneKnoten(k.id), children: k.titel })] }, k.id)))] }))] }), _jsxs("div", { className: "was-dran-ziel", children: [name && _jsx("span", { className: "klein gedaempft", children: name }), _jsx("button", { className: i === 0 ? "primaer" : undefined, onClick: () => void oeffne(s.ziel), children: zielKnopf(s.ziel) })] })] }, s.thema));
                        }) })] })), weitere.length > 0 && (_jsxs("section", { "aria-label": "Danach", children: [_jsx(Kopf, { children: lage.schwaechen.length > 0 ? "Danach" : "Zuerst dran" }), _jsx("ul", { className: "was-dran-liste", children: weitere.map((e, i) => (_jsxs("li", { className: "was-dran-zeile", "data-testid": "empfehlung", children: [_jsxs("div", { className: "was-dran-text", children: [zielName(e.ziel) && (_jsx("p", { className: "was-dran-titel", children: _jsx(Formeltext, { text: zielName(e.ziel) ?? "" }) })), _jsx("p", { className: "klein gedaempft", children: e.warum })] }), _jsx("div", { className: "was-dran-ziel", children: _jsx("button", { onClick: () => void oeffne(e.ziel), children: zielKnopf(e.ziel) }) })] }, i))) })] })), lage.muster.length > 0 && (_jsxs("section", { "aria-label": "Was sich wiederholt", children: [_jsx(Kopf, { children: "Was sich wiederholt" }), _jsx("ul", { className: "liste-schlicht", children: lage.muster.map((m) => (_jsx("li", { className: "klein", children: m.text }, m.typ))) })] })), lage.ohne_thema.length > 0 && (_jsxs("p", { className: "klein gedaempft", children: [lage.ohne_thema.join(", "), ": kein Thema zugeordnet, daraus l\u00E4sst sich noch nichts zum \u00DCben ableiten."] })), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler }))] }));
}
