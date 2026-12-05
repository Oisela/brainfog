import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { freiSteuerung } from "../../tutor/frei/steuerung";
import { tauriBrettApi, whiteboardOeffnen } from "../api";
import { EINHEIT, huelle } from "../geometrie";
import { farbe } from "../karten";
import { tutorBrett } from "../seite";
import { vorschau } from "../Uebersicht";
import { werkzeug } from "../werkzeug";
import "./whiteboard.css";
function beschriftung(el) {
    if ("titel" in el)
        return el.titel;
    if ("text" in el)
        return el.text;
    if ("formel" in el)
        return el.formel;
}
function Miniatur({ stand }) {
    const elemente = stand.elemente.filter((el) => el.art !== "strich" || el.punkte.length > 0);
    const kisten = vorschau({ ...stand, elemente });
    const box = huelle(kisten);
    if (!box)
        return _jsx("span", { className: "gedaempft", children: "Dieses Whiteboard ist leer." });
    const rand = Math.max(box.b, box.h) * 0.08 + 2;
    return (_jsx("svg", { "aria-hidden": "true", viewBox: `${box.x - rand} ${box.y - rand} ${box.b + 2 * rand} ${box.h + 2 * rand}`, children: kisten.map((k, i) => {
            const el = elemente[i];
            const farbton = farbe(el.farbe);
            const linie = farbton ?? "var(--rule)";
            if (el.art === "strich" || el.art === "pfeil") {
                return _jsx("polyline", { points: (el.art === "strich" ? el.punkte : [el.von, el.nach]).map((p) => p.join(",")).join(" "), fill: "none", stroke: farbton ?? "var(--ink)", vectorEffect: "non-scaling-stroke" }, el.id);
            }
            const rahmen = String(el.art) === "brett";
            const text = beschriftung(el);
            return (_jsxs("g", { children: [_jsx("rect", { x: k.x, y: k.y, width: k.b, height: k.h, rx: 0.5, fill: rahmen ? "none" : farbton ?? "var(--muted)", fillOpacity: farbton ? 0.38 : 0.18, stroke: linie, vectorEffect: "non-scaling-stroke" }), text && (_jsx("svg", { x: k.x, y: k.y, width: k.b, height: k.h, overflow: "hidden", children: _jsx("text", { x: 0.5, y: Math.min(k.h * 0.72, 2.5), fontSize: Math.min(k.h * 0.62, 2), fill: "var(--ink)", children: text.split("\n", 1)[0] }) }))] }, el.id));
        }) }));
}
export default function WhiteboardKachel({ el }) {
    const [gelesen, setGelesen] = useState();
    const [oeffnungsfehler, setOeffnungsfehler] = useState();
    const oeffnet = useRef(false);
    const stand = gelesen?.ziel === el.ziel ? gelesen.stand : undefined;
    const lesefehler = gelesen?.ziel === el.ziel ? gelesen.fehler : undefined;
    const fehler = oeffnungsfehler?.ziel === el.ziel ? oeffnungsfehler.text : lesefehler;
    useEffect(() => {
        let aktuell = true;
        // Reading a preview must not switch the active board or its chat.
        tauriBrettApi.lesen(el.ziel).then((s) => aktuell && setGelesen({ ziel: el.ziel, stand: s }), (f) => aktuell && setGelesen({ ziel: el.ziel, fehler: String(f) }));
        return () => { aktuell = false; };
    }, [el.ziel]);
    async function oeffne() {
        if (!stand || oeffnet.current)
            return;
        oeffnet.current = true;
        setOeffnungsfehler(undefined);
        try {
            const ziel = await whiteboardOeffnen(el.ziel);
            tutorBrett.setze({ art: "brett", brett: ziel.id, titel: ziel.titel });
            await freiSteuerung.frisch();
        }
        catch (f) {
            setOeffnungsfehler({ ziel: el.ziel, text: String(f) });
        }
        finally {
            oeffnet.current = false;
        }
    }
    return (_jsxs("div", { className: "brett-el brett-whiteboard", "data-id": el.id, role: "button", tabIndex: 0, "aria-label": stand ? `Whiteboard öffnen: ${stand.titel}` : "Whiteboard-Kachel", "aria-disabled": !stand, title: "Whiteboard per Doppelklick \u00F6ffnen", style: { left: el.x * EINHEIT, top: el.y * EINHEIT, width: el.b * EINHEIT, height: el.h * EINHEIT, borderColor: farbe(el.farbe) }, onDoubleClick: (e) => {
            if (werkzeug.wahl() !== "schieben")
                return;
            e.stopPropagation();
            void oeffne();
        }, onKeyDown: (e) => {
            if (e.key !== "Enter" && e.key !== " ")
                return;
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat)
                void oeffne();
        }, children: [stand && _jsx("span", { className: "brett-whiteboard-titel", children: stand.titel }), _jsx("div", { className: "brett-whiteboard-vorschau", children: fehler ? _jsx("span", { className: "fehler", role: "status", children: fehler })
                    : stand ? _jsx(Miniatur, { stand: stand }) : _jsx("span", { className: "gedaempft", children: "Whiteboard wird geladen \u2026" }) })] }));
}
