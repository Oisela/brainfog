import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, } from "react";
import { BEHERRSCHUNG, tiefeWort } from "./darstellung";
import { begrenze, einpassen, grenzen, mitte, nachbar, TEXT_AB, verschiebe, zeige, zoome, zoomeMitte, } from "./kamera";
import { kantenPfad, KNOTEN_B, KNOTEN_H, zeilenVon } from "./layout";
/** Room for the axis (left) and the group labels (top), they lie on top of the drawing. */
const ACHSE_B = 84;
const KOPF_H = 52;
/** Before the first measurement, and in tests, which have no layout. */
const ERSATZ = { b: 900, h: 600 };
const PFEIL_SCHRITT = 64;
const ZOOM_SCHRITT = 1.25;
const ZIEHEN_AB = 4;
const PFEILE = {
    ArrowLeft: "links",
    ArrowRight: "rechts",
    ArrowUp: "hoch",
    ArrowDown: "runter",
};
/**
 * Everything that moves with the graph. Memoized on purpose: panning and zooming only change
 * the transform around it, so this part (113 nodes and more) is not rendered again for them.
 */
const Inhalt = memo(function Inhalt({ layout, alle, auswahl, umfeld, mitText }) {
    const { punkte, spalten, gruppen, ebenen, kanten, verwechslungen, hoehe } = layout;
    const klasseVon = (id) => {
        if (!umfeld)
            return "";
        if (id === auswahl)
            return " gewaehlt";
        return umfeld.vor.has(id) || umfeld.nach.has(id) ? "" : " gedimmt";
    };
    // On the chain below the selection, or on the one above it.
    const kantenKlasse = (von, nach) => {
        if (!umfeld)
            return "";
        const darunter = umfeld.vor.has(von) && (nach === auswahl || umfeld.vor.has(nach));
        const darueber = umfeld.nach.has(nach) && (von === auswahl || umfeld.nach.has(von));
        return darunter || darueber ? " aktiv" : " gedimmt";
    };
    return (_jsxs(_Fragment, { children: [gruppen.map((g) => (_jsx("rect", { className: "gk-gruppe", x: g.x0 - 8, y: -20, width: g.x1 - g.x0 + 16, height: hoehe + 40, rx: 8 }, g.id))), spalten.slice(1).map((s) => (_jsx("line", { className: "gk-spalte", x1: s.x0 - 6, x2: s.x0 - 6, y1: -12, y2: hoehe + 12 }, s.id))), ebenen.slice(1).map((e) => (_jsx("line", { className: "gk-ebene", x1: -8, x2: layout.breite + 8, y1: e.y0 - 36, y2: e.y0 - 36 }, e.tiefe))), kanten.map((k) => (_jsx("path", { className: `gk-kante${kantenKlasse(k.von, k.nach)}`, d: kantenPfad(punkte.get(k.von), punkte.get(k.nach)) }, `${k.von}|${k.nach}`))), verwechslungen
                .filter((k) => k.von === auswahl || k.nach === auswahl)
                .map((k) => (_jsx("path", { className: "gk-verwechslung", d: kantenPfad(punkte.get(k.von), punkte.get(k.nach)) }, `${k.von}~${k.nach}`))), [...punkte].map(([id, p]) => {
                const k = alle.get(id);
                const wort = BEHERRSCHUNG[k.beherrschung].wort;
                const zeilen = mitText ? zeilenVon(k.titel) : [];
                return (_jsxs("g", { className: `gk gk-${k.beherrschung}${klasseVon(id)}`, "data-knoten": id, transform: `translate(${p.x} ${p.y})`, role: "button", "aria-label": `${k.titel}, ${wort}`, children: [_jsx("title", { children: `${k.titel} · ${wort}` }), id === auswahl && _jsx("rect", { className: "gk-ring", x: -5, y: -5, width: KNOTEN_B + 10, height: KNOTEN_H + 10, rx: 9 }), _jsx("rect", { width: KNOTEN_B, height: KNOTEN_H, rx: 6 }), zeilen.map((z, i) => (_jsx("text", { x: 8, y: KNOTEN_H / 2 + 4 + (i - (zeilen.length - 1) / 2) * 15, children: z }, i)))] }, id));
            })] }));
});
/** The graph as a drawing with its own camera: drag, wheel and keys move it, nothing else does. */
export function GehirnGraph({ layout, alle, auswahl, umfeld, onWaehle, flaeche }) {
    const svg = useRef(null);
    const [sicht, setSicht] = useState({ ...ERSATZ, links: ACHSE_B, oben: KOPF_H });
    const [kamera, setKamera] = useState(() => einpassen(grenzen(layout), { ...ERSATZ, links: ACHSE_B, oben: KOPF_H }));
    const sichtRef = useRef(sicht);
    sichtRef.current = sicht;
    const box = useMemo(() => grenzen(layout), [layout]);
    const boxRef = useRef(box);
    boxRef.current = box;
    const zug = useRef(null);
    const gezogen = useRef(false);
    const [gemessen, setGemessen] = useState(false);
    const aendere = useCallback((f) => {
        setKamera((c) => begrenze(f(c), boxRef.current, sichtRef.current));
    }, []);
    useLayoutEffect(() => {
        const el = flaeche.current;
        if (!el)
            return;
        const miss = () => {
            const r = el.getBoundingClientRect();
            const b = r.width || ERSATZ.b;
            const h = r.height || ERSATZ.h;
            setSicht((s) => (s.b === b && s.h === h ? s : { ...s, b, h }));
            setGemessen(true);
        };
        miss();
        if (typeof ResizeObserver === "undefined")
            return;
        const beobachter = new ResizeObserver(miss);
        beobachter.observe(el);
        return () => beobachter.disconnect();
    }, [flaeche]);
    // Keys work at once after opening the view, without a click into the graph first.
    useEffect(() => flaeche.current?.focus({ preventScroll: true }), [flaeche]);
    // A new graph (another subject) starts as a whole, once the size of the view is known.
    const eingepasst = useRef(null);
    useLayoutEffect(() => {
        if (!gemessen || eingepasst.current === layout)
            return;
        eingepasst.current = layout;
        setKamera(einpassen(box, sicht));
    }, [gemessen, layout, box, sicht]);
    // A selection from the list next to the graph, or the panel taking room away.
    useEffect(() => {
        const p = auswahl ? layout.punkte.get(auswahl) : null;
        if (p)
            aendere((c) => zeige(c, p, sichtRef.current));
    }, [auswahl, layout, sicht.b, sicht.h, aendere]);
    // React registers wheel listeners as passive, which cannot stop the page from scrolling.
    useEffect(() => {
        const el = svg.current;
        if (!el)
            return;
        const onRad = (e) => {
            e.preventDefault();
            if (e.shiftKey) {
                aendere((c) => verschiebe(c, -(e.deltaY || e.deltaX), 0));
                return;
            }
            const r = el.getBoundingClientRect();
            aendere((c) => zoome(c, Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top));
        };
        el.addEventListener("wheel", onRad, { passive: false });
        return () => el.removeEventListener("wheel", onRad);
    }, [aendere]);
    function onDruck(e) {
        if (e.button !== 0)
            return;
        zug.current = { x: e.clientX, y: e.clientY, start: kamera, bewegt: false };
    }
    function onZug(e) {
        const z = zug.current;
        if (!z)
            return;
        const dx = e.clientX - z.x;
        const dy = e.clientY - z.y;
        if (!z.bewegt && Math.hypot(dx, dy) < ZIEHEN_AB)
            return;
        // Only now: captured from the start, the click would no longer reach the node.
        if (!z.bewegt)
            e.currentTarget.setPointerCapture?.(e.pointerId);
        z.bewegt = true;
        setKamera(begrenze(verschiebe(z.start, dx, dy), box, sicht));
    }
    function onLos() {
        gezogen.current = zug.current?.bewegt ?? false;
        zug.current = null;
    }
    function onKlick(e) {
        if (gezogen.current) {
            gezogen.current = false;
            return;
        }
        const k = e.target.closest?.("[data-knoten]");
        onWaehle(k?.getAttribute("data-knoten") ?? null);
    }
    function onTaste(e) {
        if (e.ctrlKey || e.metaKey || e.altKey)
            return;
        const richtung = PFEILE[e.key];
        if (richtung) {
            e.preventDefault();
            if (e.shiftKey) {
                const start = auswahl && layout.punkte.has(auswahl) ? nachbar(layout.punkte, auswahl, richtung) : mitte(layout.punkte, kamera, sicht);
                if (start)
                    onWaehle(start);
                return;
            }
            const hin = richtung === "links" ? [1, 0] : richtung === "rechts" ? [-1, 0] : richtung === "hoch" ? [0, 1] : [0, -1];
            aendere((c) => verschiebe(c, hin[0] * PFEIL_SCHRITT, hin[1] * PFEIL_SCHRITT));
        }
        else if (e.key === "+" || e.key === "=") {
            e.preventDefault();
            aendere((c) => zoomeMitte(c, ZOOM_SCHRITT, sicht));
        }
        else if (e.key === "-") {
            e.preventDefault();
            aendere((c) => zoomeMitte(c, 1 / ZOOM_SCHRITT, sicht));
        }
        else if (e.key === "0") {
            e.preventDefault();
            setKamera(einpassen(box, sicht));
        }
    }
    function zeigeBereich(r) {
        setKamera(einpassen(r, sicht));
    }
    const mitText = kamera.k >= TEXT_AB;
    const tiefste = layout.ebenen[0]?.tiefe ?? 0;
    const x = (w) => w * kamera.k + kamera.dx;
    const y = (w) => w * kamera.k + kamera.dy;
    return (_jsxs("div", { className: "gehirn-flaeche", ref: flaeche, tabIndex: 0, role: "application", "aria-label": "Wissensgraph. Pfeile verschieben, Plus und Minus zoomen, Null zeigt alles, Umschalt und Pfeile gehen von Knoten zu Knoten.", onKeyDown: onTaste, "data-testid": "gehirn-flaeche", children: [_jsx("svg", { ref: svg, onPointerDown: onDruck, onPointerMove: onZug, onPointerUp: onLos, onPointerCancel: () => (zug.current = null), onClick: onKlick, children: _jsx("g", { transform: `translate(${kamera.dx} ${kamera.dy}) scale(${kamera.k})`, "data-testid": "gehirn-kamera", children: _jsx(Inhalt, { layout: layout, alle: alle, auswahl: auswahl, umfeld: umfeld, mitText: mitText }) }) }), _jsxs("div", { className: "gehirn-kopfzeile", style: { paddingLeft: ACHSE_B }, children: [layout.gruppen.map((g) => (_jsx("button", { className: "gehirn-marke gehirn-marke-gruppe", style: { left: x(g.x0), width: Math.max(0, (g.x1 - g.x0) * kamera.k) }, title: `${g.titel}: heranzoomen`, onClick: () => zeigeBereich({ x0: g.x0, x1: g.x1, y0: 0, y1: layout.hoehe }), children: g.titel }, g.id))), layout.spalten.map((s) => {
                        const b = (s.x1 - s.x0) * kamera.k;
                        return (_jsx("button", { className: "gehirn-marke gehirn-marke-spalte", style: { left: x(s.x0), width: Math.max(0, b) }, title: `${s.titel}: heranzoomen`, onClick: () => zeigeBereich({ x0: s.x0, x1: s.x1, y0: 0, y1: layout.hoehe }), children: b >= 110 ? s.titel : b >= 24 ? s.kurz : "" }, s.id));
                    })] }), _jsx("div", { className: "gehirn-achse", style: { width: ACHSE_B }, "aria-hidden": "true", children: layout.ebenen.map((e) => (_jsx("span", { className: "gehirn-achse-marke", style: { top: y((e.y0 + e.y1) / 2) }, children: tiefeWort(e.tiefe, tiefste) }, e.tiefe))) }), _jsxs("div", { className: "gehirn-zoom", children: [_jsx("button", { onClick: () => aendere((c) => zoomeMitte(c, 1 / ZOOM_SCHRITT, sicht)), title: "Kleiner (\u2212)", "aria-label": "Kleiner", children: "\u2212" }), _jsx("button", { onClick: () => aendere((c) => zoomeMitte(c, ZOOM_SCHRITT, sicht)), title: "Gr\u00F6\u00DFer (+)", "aria-label": "Gr\u00F6\u00DFer", children: "+" }), _jsx("button", { onClick: () => setKamera(einpassen(box, sicht)), title: "Alles zeigen (0)", children: "Alles" })] })] }));
}
