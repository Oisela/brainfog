import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "../design/Dialog";
import { neueId, tauriBrettApi, useBrett } from "./api";
import { BEISPIEL, grossesBrett } from "./beispiel";
import { BrettFlaeche } from "./BrettFlaeche";
// Probe of the board surface with test data (B2) and the real boards of the vault (B3), only in a
// test vault. It goes away once the board sits in the tutor.
export function BrettProbe({ api = tauriBrettApi }) {
    const [offen, setOffen] = useState(false);
    const [bretter, setBretter] = useState(null);
    const [brett, setBrett] = useState(null);
    const [fehler, setFehler] = useState(null);
    const laden = useCallback(() => api.liste().then(setBretter, (e) => setFehler(String(e))), [api]);
    useEffect(() => void laden(), [laden]);
    const probeAnlegen = async () => {
        setFehler(null);
        try {
            const kopf = await api.anlegen("Probe-Brett");
            await laden();
            setBrett(kopf.id);
            // One line after another, so the open board shows each one arriving through the watch.
            for (const e of probeEreignisse()) {
                await new Promise((r) => setTimeout(r, PAUSE_MS));
                await api.anhaengen(kopf.id, e);
            }
        }
        catch (e) {
            setFehler(String(e));
        }
    };
    return (_jsxs("section", { "aria-labelledby": "h-brett-probe", children: [_jsx("h2", { id: "h-brett-probe", children: "Brett-Probe" }), _jsx("p", { className: "gedaempft", children: "Probe der Brett-Fl\u00E4che mit Testdaten und den Brettern dieses Vaults, nur im Test-Vault. Sie verschwindet, wenn das Brett im Tutor ist." }), _jsx("button", { type: "button", onClick: () => setOffen(true), children: "Brett-Probe \u00F6ffnen" }), _jsx("h3", { children: "Bretter in diesem Vault" }), bretter === null ? (_jsx("p", { className: "gedaempft", children: "l\u00E4dt \u2026" })) : bretter.length === 0 ? (_jsx("p", { className: "gedaempft", children: "Noch keine Bretter." })) : (_jsx("ul", { className: "brett-probe-liste", children: bretter.map((b) => (_jsx("li", { children: _jsxs("button", { type: "button", onClick: () => setBrett(b.id), children: [b.titel, " \u00F6ffnen"] }) }, b.id))) })), _jsx("button", { type: "button", onClick: probeAnlegen, children: "Probe-Brett anlegen" }), fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler })), offen && _jsx(ProbeFenster, { onSchliessen: () => setOffen(false) }), brett && _jsx(EchtesBrett, { api: api, id: brett, onSchliessen: () => setBrett(null) })] }));
}
export const PAUSE_MS = 700;
/** A few lines as the app writes them, `wer: ich`, for the probe board. */
export function probeEreignisse() {
    const [titel, kasten, formel] = [neueId(), neueId(), neueId()];
    return [
        { art: "brett_lege", wer: "ich", schritt: 1, satz: "Ein Brett, das die Probe selbst beschreibt.", element: { art: "text", id: titel, groesse: "gross", text: "Probe-Brett", x: 4, y: 2 } },
        { art: "brett_lege", wer: "ich", schritt: 1, element: { art: "kasten", id: kasten, titel: "Ein Kasten", b: 50, h: 24, x: 2, y: 10 } },
        { art: "brett_lege", wer: "ich", schritt: 2, element: { art: "formel", id: formel, formel: "$E = mc^2$", x: 70, y: 18 } },
        { art: "brett_verbinde", wer: "ich", id: neueId(), von: formel, nach: kasten, text: "gehört dazu" },
    ];
}
/** A real board of the vault, live: what another process appends shows up here. */
function EchtesBrett({ api, id, onSchliessen }) {
    const { stand, fehler } = useBrett(api, id);
    return (_jsxs(Dialog, { className: "dialog brett-probe", label: "Brett", onSchliessen: onSchliessen, portal: true, children: [_jsxs("div", { className: "brett-probe-kopf", children: [_jsxs("h2", { children: [stand?.titel ?? "Brett", " ", _jsx("span", { className: "chip", children: "live" })] }), stand && stand.gemeldet.length > 0 && (_jsxs("span", { className: "gedaempft", children: [stand.gemeldet.length, " ", stand.gemeldet.length === 1 ? "Zeile" : "Zeilen", " \u00FCbersprungen"] })), _jsx("button", { type: "button", onClick: onSchliessen, children: "Schlie\u00DFen" })] }), fehler ? (_jsx("p", { className: "fehler", role: "alert", children: fehler })) : stand ? (_jsx(BrettFlaeche, { stand: stand })) : (_jsx("p", { className: "gedaempft", children: "l\u00E4dt \u2026" }))] }));
}
function ProbeFenster({ onSchliessen }) {
    const [gross, setGross] = useState(false);
    const stand = useMemo(() => (gross ? grossesBrett() : BEISPIEL), [gross]);
    // Time from the switch to the first painted frame, for the load measurement in the PR.
    const start = useRef(performance.now());
    const [ms, setMs] = useState(null);
    useLayoutEffect(() => {
        requestAnimationFrame(() => requestAnimationFrame(() => setMs(Math.round(performance.now() - start.current))));
    }, [stand]);
    const wechsle = (g) => {
        start.current = performance.now();
        setMs(null);
        setGross(g);
    };
    return (_jsxs(Dialog, { className: "dialog brett-probe", label: "Brett-Probe", onSchliessen: onSchliessen, portal: true, children: [_jsxs("div", { className: "brett-probe-kopf", children: [_jsxs("h2", { children: ["Brett-Probe ", _jsx("span", { className: "chip", children: "Probe" })] }), _jsxs("span", { className: "auswahl", role: "group", "aria-label": "Brett", children: [_jsx("button", { type: "button", "aria-pressed": !gross, onClick: () => wechsle(false), children: "Beispiel-Brett" }), _jsx("button", { type: "button", "aria-pressed": gross, onClick: () => wechsle(true), children: "300 Elemente" })] }), _jsx("span", { className: "gedaempft", "data-testid": "brett-erstes-bild", children: ms === null ? "zeichnet …" : `erstes Bild nach ${ms} ms` }), _jsx("button", { type: "button", onClick: onSchliessen, children: "Schlie\u00DFen" })] }), _jsx(BrettFlaeche, { stand: stand })] }));
}
