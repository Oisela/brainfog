import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useContext, useId, useMemo, useState, useSyncExternalStore } from "react";
import { BrettKontext, Text } from "../karten";
import { gesetzt } from "../formel/umformung";
import { alsTex, parseAusdruck } from "./ausdruck";
import { abonniereAuswahl, leseAuswahl } from "./auswahl";
import "./graph-tabelle.css";
// Same color mapping as `FARBEN` in `../karten.tsx` (kept local because `karten.tsx` is shared).
const FARBEN = {
    accent: "var(--accent)",
    gruen: "var(--x2)",
    orange: "var(--x3)",
    pink: "var(--x4)",
    rot: "var(--bad)",
    ink: "var(--ink)",
    muted: "var(--muted)",
    gelb: "var(--sk-gelb)",
    blau: "var(--sk-blau)",
    himmelblau: "var(--sk-himmelblau)",
    tuerkis: "var(--sk-tuerkis)",
    hellgruen: "var(--sk-hellgruen)",
    mint: "var(--sk-mint)",
    sand: "var(--sk-sand)",
    pfirsich: "var(--sk-pfirsich)",
    rosa: "var(--sk-rosa)",
    lila: "var(--sk-lila)",
    lavendel: "var(--sk-lavendel)",
};
const STANDARDFARBEN = ["var(--accent)", "var(--x2)", "var(--x3)", "var(--x4)", "var(--x5)"];
const funktionsFarbe = (f, i) => f.farbe && Object.hasOwn(FARBEN, f.farbe) ? FARBEN[f.farbe] : STANDARDFARBEN[i % STANDARDFARBEN.length];
const STUETZSTELLEN = 300;
/** A curve's name in the legend: its own, else its expression as a formula, raw only if that does not set. */
export function legende(f, namen = []) {
    if (f.name)
        return f.name;
    const tex = alsTex(f.ausdruck, namen);
    return tex !== null && gesetzt(tex, "keins") !== null ? `$${tex}$` : f.ausdruck;
}
const beschriftung = (a) => (a.name ? (a.einheit ? `${a.name} in ${a.einheit}` : a.name) : "");
function graphGeometrie(el) {
    const xLabel = beschriftung(el.x_achse);
    const yLabel = beschriftung(el.y_achse);
    const svgW = Math.max(180, el.b * 10 - 32);
    // At least half as high as wide: a low tile made the curve flat (test Z1); the picture then
    // shrinks to fit the tile instead.
    const svgH = Math.max(Math.round(svgW / 2), el.h * 10 -
        64 -
        (el.regler?.length ?? 0) * 24 -
        (el.funktionen.length > 1 ? 22 : 0) -
        (yLabel ? 20 : 0) -
        (xLabel ? 20 : 0));
    const padL = 44;
    const padR = 14;
    const padT = 10;
    const padB = 22;
    const plotW = Math.max(20, svgW - padL - padR);
    const plotH = Math.max(20, svgH - padT - padB);
    const sx = (x) => padL + ((x - el.x_achse.von) / (el.x_achse.bis - el.x_achse.von)) * plotW;
    const sy = (y) => padT + plotH - ((y - el.y_achse.von) / (el.y_achse.bis - el.y_achse.von)) * plotH;
    return { xLabel, yLabel, svgW, svgH, padL, padT, plotW, plotH, sx, sy };
}
/** Maps `[x, y]` in axis units to SVG viewBox coordinates, or `null` when outside the axes. */
export function graphPunkt(el, punkt) {
    if (punkt.length < 2)
        return null;
    const [px, py] = punkt;
    if (!Number.isFinite(px) || !Number.isFinite(py))
        return null;
    if (px < el.x_achse.von || px > el.x_achse.bis || py < el.y_achse.von || py > el.y_achse.bis)
        return null;
    if (el.x_achse.bis <= el.x_achse.von || el.y_achse.bis <= el.y_achse.von)
        return null;
    const { svgW, svgH, sx, sy } = graphGeometrie(el);
    return { x: sx(px), y: sy(py), svgW, svgH };
}
/** Nice round tick marks (1, 2 or 5 × 10^n), aiming for 5 to 8 ticks across `[von, bis]`. */
function schritte(von, bis) {
    const spanne = bis - von;
    if (!(spanne > 0))
        return [];
    const exp = Math.floor(Math.log10(spanne / 6));
    let bester = Math.pow(10, exp);
    let abstand = Infinity;
    for (const e of [exp - 1, exp, exp + 1]) {
        const basis = Math.pow(10, e);
        for (const m of [1, 2, 5]) {
            const s = m * basis;
            const n = Math.floor(bis / s + 1e-9) - Math.ceil(von / s - 1e-9) + 1;
            const d = n >= 5 && n <= 8 ? Math.abs(n - 6) * 0.1 : Math.abs(n - 6) + 10;
            if (d < abstand) {
                abstand = d;
                bester = s;
            }
        }
    }
    const start = Math.ceil(von / bester - 1e-9);
    const ende = Math.floor(bis / bester + 1e-9);
    const werte = [];
    for (let k = start; k <= ende; k++) {
        const v = k * bester;
        werte.push(Math.abs(v) < bester * 1e-9 ? 0 : Number(v.toPrecision(12)));
    }
    return werte;
}
function kurvenPfad(fn, varName, werte, xAchse, yAchse, sx, sy) {
    const xSpan = xAchse.bis - xAchse.von;
    const ySpan = yAchse.bis - yAchse.von;
    if (!(xSpan > 0 && ySpan > 0))
        return "";
    const teile = [];
    let unten = false;
    let prevX = NaN;
    let prevY = NaN;
    for (let i = 0; i <= STUETZSTELLEN; i++) {
        const x = xAchse.von + (i / STUETZSTELLEN) * xSpan;
        const y = fn({ ...werte, [varName]: x });
        if (!Number.isFinite(y)) {
            unten = false;
            prevX = NaN;
            prevY = NaN;
            continue;
        }
        const aussen = y > yAchse.bis || y < yAchse.von;
        const sprung = Number.isFinite(prevY) &&
            (Math.abs(y - prevY) > ySpan * 2 ||
                (prevY < yAchse.von && y > yAchse.bis) ||
                (prevY > yAchse.bis && y < yAchse.von));
        const beideAussen = Number.isFinite(prevY) &&
            ((prevY > yAchse.bis && y > yAchse.bis) || (prevY < yAchse.von && y < yAchse.von));
        if (sprung || beideAussen) {
            if (!aussen) {
                teile.push(`M${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`);
                unten = true;
            }
            else {
                unten = false;
            }
        }
        else if (!unten) {
            if (Number.isFinite(prevY) && (prevY > yAchse.bis || prevY < yAchse.von)) {
                teile.push(`M${sx(prevX).toFixed(1)} ${sy(prevY).toFixed(1)} L${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`);
                unten = true;
            }
            else if (!aussen) {
                teile.push(`M${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`);
                unten = true;
            }
        }
        else {
            teile.push(`L${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`);
        }
        prevX = x;
        prevY = y;
    }
    return teile.join(" ");
}
/** Graph tile (0.6, I1): fixed-scale axes, curves, sliders with dashed reference curve and linked table points. */
export function GraphKachel({ el, style }) {
    const brett = useContext(BrettKontext);
    const auswahl = useSyncExternalStore(abonniereAuswahl, leseAuswahl);
    const clipId = useId();
    const varName = el.variable ?? "x";
    const namen = useMemo(() => [varName, ...(el.regler ?? []).map((r) => r.name)], [varName, el.regler]);
    const geparst = useMemo(() => el.funktionen.map((f) => parseAusdruck(f.ausdruck, namen)), [el.funktionen, namen]);
    const reglerKey = (el.regler ?? [])
        .map((r) => `${r.name}:${r.von}:${r.bis}:${r.wert}:${r.schritt ?? ""}`)
        .join("|");
    const basisRegler = useMemo(() => {
        const w = {};
        for (const r of el.regler ?? [])
            w[r.name] = r.wert;
        return w;
    }, [reglerKey]);
    const [reglerStand, setReglerStand] = useState(() => ({ key: reglerKey, werte: basisRegler }));
    if (reglerStand.key !== reglerKey)
        setReglerStand({ key: reglerKey, werte: basisRegler });
    const reglerWerte = reglerStand.key === reglerKey ? reglerStand.werte : basisRegler;
    const weichtAb = (el.regler ?? []).some((r) => (reglerWerte[r.name] ?? r.wert) !== r.wert);
    const { xLabel, yLabel, svgW, svgH, padL, padT, plotW, plotH, sx, sy } = graphGeometrie(el);
    const xTicks = useMemo(() => schritte(el.x_achse.von, el.x_achse.bis), [el.x_achse.von, el.x_achse.bis]);
    const yTicks = useMemo(() => schritte(el.y_achse.von, el.y_achse.bis), [el.y_achse.von, el.y_achse.bis]);
    // 300 samples per curve: only again when what they are drawn from changes, not on every render
    // of the board (audit 0.6, finding 2).
    const [kurven, altKurven] = useMemo(() => {
        const pfade = (werte) => geparst.map((fn) => typeof fn === "function" ? kurvenPfad(fn, varName, werte, el.x_achse, el.y_achse, sx, sy) : "");
        return [pfade(reglerWerte), weichtAb ? pfade(basisRegler) : []];
        // The axes by value (a new state brings new objects); `sx`/`sy` follow from them and the plot size.
    }, [geparst, varName, reglerWerte, basisRegler, weichtAb, el.x_achse.von, el.x_achse.bis, el.y_achse.von, el.y_achse.bis, plotW, plotH]);
    const fehler = geparst.filter((p) => typeof p === "string");
    // Linked tables pointing at this graph: one filled point per selected row.
    const ersteFn = typeof geparst[0] === "function" ? geparst[0] : null;
    const punkte = (brett?.elemente ?? []).flatMap((tab) => {
        if (tab.art !== "tabelle" || tab.graph !== el.id)
            return [];
        const idx = auswahl.get(tab.id);
        const zeile = idx !== undefined ? tab.zeilen[idx] : undefined;
        const x = zeile?.[0];
        if (typeof x !== "number" || !Number.isFinite(x))
            return [];
        const y = typeof zeile?.[1] === "number" && Number.isFinite(zeile[1])
            ? zeile[1]
            : ersteFn
                ? ersteFn({ ...reglerWerte, [varName]: x })
                : NaN;
        if (!Number.isFinite(y) || x < el.x_achse.von || x > el.x_achse.bis || y < el.y_achse.von || y > el.y_achse.bis) {
            return [];
        }
        return [{ id: tab.id, cx: sx(x), cy: sy(y) }];
    });
    const groesseKlasse = el.groesse ? ` brett-graph-${el.groesse}` : "";
    return (_jsxs("div", { className: `brett-el brett-kachel brett-graph${groesseKlasse}`, "data-id": el.id, style: style, children: [_jsx("div", { className: "brett-kasten-titel", children: _jsx(Text, { text: el.titel ?? "Graph" }) }), el.funktionen.length > 1 && (_jsx("div", { className: "brett-graph-legende", children: el.funktionen.map((f, i) => (_jsxs("span", { className: "brett-graph-legende-punkt", children: [_jsx("span", { className: "brett-graph-farbe", style: { background: funktionsFarbe(f, i) } }), _jsx(Text, { text: legende(f, namen) })] }, i))) })), yLabel && (_jsx("div", { className: "brett-graph-y", children: _jsx(Text, { text: yLabel }) })), _jsxs("svg", { className: "brett-graph-svg", viewBox: `0 0 ${svgW} ${svgH}`, width: "100%", children: [_jsx("defs", { children: _jsx("clipPath", { id: clipId, children: _jsx("rect", { x: padL, y: padT, width: plotW, height: plotH }) }) }), el.x_achse.von < 0 && el.x_achse.bis > 0 && (_jsx("line", { className: "brett-graph-null", x1: sx(0), y1: padT, x2: sx(0), y2: padT + plotH })), el.y_achse.von < 0 && el.y_achse.bis > 0 && (_jsx("line", { className: "brett-graph-null", x1: padL, y1: sy(0), x2: padL + plotW, y2: sy(0) })), _jsx("line", { className: "brett-graph-achse", x1: padL, y1: padT, x2: padL, y2: padT + plotH }), _jsx("line", { className: "brett-graph-achse", x1: padL, y1: padT + plotH, x2: padL + plotW, y2: padT + plotH }), xTicks.map((v) => (_jsxs("g", { transform: `translate(${sx(v)}, ${padT + plotH})`, children: [_jsx("line", { className: "brett-graph-achse", y1: 0, y2: 4 }), _jsx("text", { className: "brett-graph-tick", y: 15, textAnchor: "middle", children: v.toLocaleString("de-DE") })] }, v))), yTicks.map((v) => (_jsxs("g", { transform: `translate(${padL}, ${sy(v)})`, children: [_jsx("line", { className: "brett-graph-achse", x1: -4, x2: 0 }), _jsx("text", { className: "brett-graph-tick", x: -7, textAnchor: "end", dominantBaseline: "central", children: v.toLocaleString("de-DE") })] }, v))), _jsxs("g", { clipPath: `url(#${clipId})`, children: [altKurven.map((d, i) => d ? _jsx("path", { className: "brett-graph-alt", d: d, stroke: funktionsFarbe(el.funktionen[i], i) }, `alt-${i}`) : null), kurven.map((d, i) => d ? _jsx("path", { className: "brett-graph-kurve", d: d, stroke: funktionsFarbe(el.funktionen[i], i) }, i) : null), punkte.map((p) => (_jsx("circle", { className: "brett-graph-punkt", cx: p.cx, cy: p.cy, r: 5 }, p.id)))] })] }), xLabel && (_jsx("div", { className: "brett-graph-x", children: _jsx(Text, { text: xLabel }) })), fehler.map((m, i) => (_jsx("p", { className: "brett-graph-fehler", role: "status", children: m }, i))), el.regler && el.regler.length > 0 && (_jsx("div", { className: "brett-graph-regler", children: el.regler.map((r) => {
                    const wert = reglerWerte[r.name] ?? r.wert;
                    return (_jsxs("label", { children: [_jsx("span", { children: r.name }), _jsx("input", { type: "range", min: r.von, max: r.bis, step: r.schritt ?? "any", value: wert, "aria-label": r.name, onPointerDown: (e) => e.stopPropagation(), onChange: (e) => {
                                    const neu = Number(e.target.value);
                                    setReglerStand((s) => ({ key: reglerKey, werte: { ...s.werte, [r.name]: neu } }));
                                } }), _jsx("span", { className: "brett-graph-regler-wert", children: wert.toLocaleString("de-DE") })] }, r.name));
                }) }))] }));
}
