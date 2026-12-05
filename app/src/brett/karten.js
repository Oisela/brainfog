import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { createContext, lazy, memo, Suspense, useContext } from "react";
import { formelTeile } from "../markdown/render";
import { gesetzt, innen } from "./formel/umformung";
import { Herkunft } from "./formel/Herkunft";
import { gefuellt, Steckplatz } from "../design/steckplatz";
import { wegStationen, ZUSAMMENFASSUNG } from "./abschluss";
import { EINHEIT, huelle, spitze, umSkizze } from "./geometrie";
import { AusschnittKarte } from "./AusschnittKarte";
import { BildKachel } from "./kacheln/Bild";
import { TafelKarte } from "./kacheln/Erklaer";
import { FrageKarte } from "./FrageKarte";
import { RahmenKarte } from "./RahmenKarte";
import { Platzhalter } from "./kacheln/Platzhalter";
import { GraphKachel } from "./kacheln/Graph";
import { LektionKachel } from "./kacheln/Lektion";
import { LoesungsblattKachel } from "./kacheln/Loesungsblatt";
import { PdfKachel } from "./kacheln/Pdf";
import { GRUPPE } from "./flaeche";
import { RechnungKachel } from "./kacheln/Rechnung";
import { StrichKachel } from "./kacheln/Strich";
import { TabelleKachel } from "./kacheln/Tabelle";
// The card table: one row per element art. A new art is one row here plus one component; an art
// missing here (from a newer version) comes in `fremde` and is only counted on the board.
// three.js is large and most boards have no 3D tile: it loads with the first one (audit 0.6, finding 10).
const DreidKachel = lazy(() => import("./kacheln/DreiD").then((m) => ({ default: m.DreidKachel })));
// The same color words as the templates (docs/beispiel/vault/vorlagen/zeiger), on theme tokens.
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
// An unknown color word draws as no color.
export const farbe = (f) => (typeof f === "string" && Object.hasOwn(FARBEN, f) ? FARBEN[f] : undefined);
/** The board the cards lie on: a `frage` answers to it and shows its answers (BRETT-K2). */
export const BrettKontext = createContext(null);
const px = (einheiten) => einheiten * EINHEIT;
function lage(el, mehr = {}) {
    return { left: px(el.x), top: px(el.y), color: farbe(el.farbe), ...mehr };
}
// Punctuation right after a formula: it stays on the formula's line (test Z1: a line began with ", dann").
const DANACH = /^[,.;:!?)\]]+/;
/**
 * Model text with embedded `$…$` (contract: every text field). Text stays text nodes; formulas go
 * through the formula engine with nothing trusted: one KaTeX cannot set shows as a hint, never as source.
 */
export function Text({ text }) {
    const teile = formelTeile(text, true);
    return (_jsx(_Fragment, { children: teile.map((t, i) => {
            if (!t.formel)
                return teile[i - 1]?.formel ? t.wert.replace(DANACH, "") : t.wert;
            const html = gesetzt(t.wert, "keins");
            const formel = html === null ? _jsx("span", { className: "brett-formel-kaputt", children: "Diese Formel l\u00E4sst sich nicht setzen." }, i) : _jsx("span", { dangerouslySetInnerHTML: { __html: html } }, i);
            const danach = teile[i + 1] && !teile[i + 1].formel ? (DANACH.exec(teile[i + 1].wert)?.[0] ?? "") : "";
            return danach ? (_jsxs("span", { className: "brett-ohne-umbruch", children: [formel, danach] }, i)) : (formel);
        }) }));
}
// Drawings a label or a part of a sketch belongs to: `bretter/platz.rs` lays those inside them or
// right beside them at half height (`an`), in board units as the log has them.
const ZEICHNUNGEN = new Set(["pfad", "kasten", "bild"]);
const ortVon = (el) => el.art === "pfeil" ? { x: Math.min(el.von[0], el.nach[0]), y: Math.min(el.von[1], el.nach[1]) } : "x" in el ? el : null;
/**
 * The drawing `el` was laid at, if any: nothing to frame then, it is part of that drawing (test Z1).
 * `vorher`: only drawings laid before it, as the tutor lays a label after its drawing.
 */
export function zeichnungVon(el, elemente, vorher = false) {
    const o = ortVon(el);
    const i = vorher ? (elemente?.findIndex((d) => d.id === el.id) ?? -1) : -1;
    return o
        ? (i < 0 ? elemente : elemente.slice(0, i))?.find((d) => {
            if (d.id === el.id || !ZEICHNUNGEN.has(d.art))
                return false;
            const z = d;
            return o.x >= z.x && o.x <= z.x + z.b + 1.5 && o.y >= z.y - 0.5 && o.y <= z.y + z.h;
        })
        : undefined;
}
/**
 * The frames of sketches (test Z1, design `erklaeren/`): one for each path of the tutor laid at no
 * drawing before it, around it and all that was laid at it (labels, arrows, parts), in the measured
 * world pixels of `kisten`.
 */
export function skizzen(elemente, kisten) {
    const von = skizzeVon(elemente);
    const nachId = new Map(elemente.map((e) => [e.id, e]));
    const gruppen = new Map();
    for (const el of elemente) {
        const k = kisten.get(el.id);
        const w = nachId.get(von.get(el.id) ?? el.id);
        if (k && w && skizzeDesTutors(w))
            gruppen.set(w.id, [...(gruppen.get(w.id) ?? []), k]);
    }
    return [...gruppen].map(([id, ks]) => ({ id, kiste: huelle(ks) }));
}
/** Only a path of the tutor at no drawing is a sketch of its own (#567: a path in a box follows its box). */
const skizzeDesTutors = (el) => el.art === "pfad" && el.wer !== "ich";
/** For what was laid at a drawing (also at a part of it), the ID of the drawing it all hangs on; the frame and `entzerre` take them together. */
export function skizzeVon(elemente) {
    const wurzel = (el) => {
        const d = zeichnungVon(el, elemente, true);
        return d ? wurzel(d) : el;
    };
    const von = new Map();
    for (const el of elemente) {
        const w = wurzel(el);
        if (w !== el)
            von.set(el.id, w.id);
    }
    return von;
}
/**
 * Whether `el` is part of a sketch of the tutor: not dragged, as its path is not (#567). The push of
 * the sketch is only shown, so a moved label jumped by it again or left as a free „Merksatz“.
 */
export function teilEinerSkizze(el, elemente) {
    const w = elemente.find((d) => d.id === skizzeVon(elemente).get(el.id));
    return !!w && skizzeDesTutors(w);
}
/**
 * A formula or note of the tutor stands on a tile with frame and title like a calculation or a
 * graph (design `erklaeren/`, test Z1); one at a drawing is its label, a heading or his own stays
 * free. A line alone in its calculation is a formula with marks (#545 lays it so). The titles by ID;
 * a note is named by the part of its block in `teile` (`teileDerKacheln`), else „Merksatz“; a
 * station ticked off as a whole (`abgehakt`) says so in its title; `hilfe1` are the Hilfe 1 tiles of a running exercise (`hilfe1Paare`).
 */
export function rahmenTitel(elemente, teile = new Map(), haken = new Map(), hilfe1 = new Map()) {
    const titel = new Map();
    const zeilen = new Map();
    for (const el of elemente)
        if (el.art === "zeile")
            zeilen.set(el.rechnung, (zeilen.get(el.rechnung) ?? 0) + 1);
    for (const el of elemente) {
        const allein = el.art === "zeile" && zeilen.get(el.rechnung) === 1;
        if (el.wer === "ich" || (el.art !== "formel" && el.art !== "text" && !allein) || (el.art === "text" && el.groesse === "gross") || zeichnungVon(el, elemente))
            continue;
        const teil = teile.get(el.id) ?? "";
        // A part of a summary is named as in the design, a formula too (Vortest Z2: „Merksatz“ tiles);
        // Hilfe 1 gets its own title and help colour instead of „Merksatz“ (0.8, F5, point 2).
        const name = hilfe1.has(el.id) ? "Hilfe 1 · in einfachen Worten" : (ZUSAMMENFASSUNG[teil] ?? (el.art === "text" ? (NOTIZ_TITEL[teil] ?? "Merksatz") : "Formel"));
        titel.set(el.id, name + (haken.get(el.id)?.has(-1) ? " ✓" : ""));
    }
    return titel;
}
/** The way of a summary as a line of stations (design `lehren/`, Zusammenfassen), the last one reached; else the note as written. */
function Weg({ text }) {
    const stationen = wegStationen(text);
    if (!stationen)
        return _jsx(Text, { text: text });
    return (_jsx("ol", { className: "weg", children: stationen.map((s, i) => (_jsx("li", { className: `weg-station${s.sackgasse ? " sackgasse" : ""}${i === stationen.length - 1 ? " ziel" : ""}`, children: _jsx(Text, { text: s.text }) }, i))) }));
}
/** Titles of a note by the part of its block (`bretter/arten.rs`) where the part names what it says (test Z1b: every text was „Merksatz“). */
const NOTIZ_TITEL = {
    satz: "Satz",
    idee: "Idee",
    schluss: "Schluss",
    bedingung: "Bedingung",
    voraussetzung: "Voraussetzung",
    voraussetzungen: "Voraussetzungen",
    gilt: "Gilt",
    vorzeichen: "Vorzeichen",
    spezialfall: "Spezialfall",
    ergebnis: "Ergebnis",
    kern: "Kern",
    deuten: "Deutung",
    rand: "Rand",
    guete: "Wie gut",
};
export const AbgehaktKontext = createContext(new Map());
/** `rahmenTitel` of the board the cards lie on; none outside a board. */
export const RahmenKontext = createContext(new Map());
/**
 * `formel` and `zeile.formel` are exactly one `$…$`; anything else shows as plain text. What KaTeX
 * cannot set never shows as an error (0.6): the formula engine checks it first.
 */
function Formel({ quelle, vertrauen }) {
    const tex = innen(quelle);
    if (tex === null)
        return _jsx(_Fragment, { children: quelle });
    const html = gesetzt("\\displaystyle " + tex, vertrauen);
    if (html === null)
        return _jsx("span", { className: "brett-formel-kaputt", children: "Diese Formel l\u00E4sst sich nicht setzen." });
    return _jsx("span", { dangerouslySetInnerHTML: { __html: html } });
}
/** Whether the line from `a` to `b` runs more up and down than sideways. */
const steil = (a, b) => Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]);
/**
 * Where an arrow's label goes (test Z1b: on a slanted arrow the centred label lay on the line):
 * beside a steep one, above a flat one, and for a slanted one into the corner at its middle that
 * the line does not run through.
 */
const marke = (a, b) => {
    const faellt = Math.sign((b[0] - a[0]) * (b[1] - a[1]));
    if (steil(a, b))
        return faellt > 0 ? " seitlich oben" : faellt < 0 ? " seitlich unten" : " seitlich";
    return faellt > 0 ? " rechts" : faellt < 0 ? " links" : "";
};
// Only path commands, numbers, signs, dots, commas and spaces (contract): `d` never carries markup.
export const PFAD_OK = /^[MLHVCSQTAZmlhvcsqtaz0-9.,+\- ]{1,5000}$/;
// A formula of the tutor with origin and mark (0.8, A3) stands in the formula color.
const mitHerkunft = (el) => (el.herkunft || el.marke ? " brett-mit-herkunft" : "");
export const KARTEN = {
    text: ({ el }) => {
        const titel = useContext(RahmenKontext).get(el.id);
        const istWeg = !!titel?.startsWith(ZUSAMMENFASSUNG.weg) && !!wegStationen(el.text);
        const hilfe = !!titel?.startsWith("Hilfe 1 · ");
        return (_jsx("div", { className: `brett-el brett-text brett-${el.groesse ?? "normal"}${titel ? " brett-gerahmt" : ""}${hilfe ? " brett-hilfe1" : ""}${"wer" in el && el.wer === "ich" ? " brett-eigen-text" : ""}`, "data-id": el.id, "data-titel": titel, style: lage(el, el.b ? (istWeg ? { minWidth: px(el.b) } : { width: px(el.b) }) : {}), children: istWeg ? _jsx(Weg, { text: el.text }) : _jsx(Text, { text: el.text }) }));
    },
    formel: ({ el }) => {
        const titel = useContext(RahmenKontext).get(el.id);
        return (_jsxs("div", { className: `brett-el brett-formel${titel ? " brett-gerahmt" : ""}${mitHerkunft(el)}`, "data-id": el.id, "data-titel": titel, style: lage(el), children: [_jsx(Formel, { quelle: el.formel, vertrauen: "keins" }), _jsx(Herkunft, { kachel: el.id, herkunft: el.herkunft, marke: el.marke })] }));
    },
    zeile: ({ el }) => {
        const titel = useContext(RahmenKontext).get(el.id);
        return (
        // Term marks `t-…` stay in the markup: the tutor points at a term by its mark (0.6).
        _jsxs("div", { className: `brett-el brett-zeile${titel ? " brett-gerahmt" : ""}${mitHerkunft(el)}`, "data-id": el.id, "data-titel": titel, "data-rechnung": el.rechnung, style: lage(el), children: [_jsx(Formel, { quelle: el.formel, vertrauen: "marken" }), el.warum && (_jsx("span", { className: "brett-warum", children: _jsx(Text, { text: el.warum }) })), _jsx(Herkunft, { kachel: el.id, herkunft: el.herkunft, marke: el.marke })] }));
    },
    kasten: ({ el }) => (_jsx("div", { className: "brett-el brett-kasten", "data-id": el.id, style: lage(el, { width: px(el.b), height: px(el.h), borderColor: farbe(el.farbe) }), children: el.titel && (_jsx("span", { className: "brett-kasten-titel", children: _jsx(Text, { text: el.titel }) })) })),
    pfeil: ({ el }) => {
        const rand = 12;
        const x0 = Math.min(el.von[0], el.nach[0]), y0 = Math.min(el.von[1], el.nach[1]);
        const a = [px(el.von[0] - x0) + rand, px(el.von[1] - y0) + rand];
        const b = [px(el.nach[0] - x0) + rand, px(el.nach[1] - y0) + rand];
        return (_jsxs("div", { className: "brett-el brett-pfeil", "data-id": el.id, style: lage({ x: x0, y: y0, farbe: el.farbe }, { marginLeft: -rand, marginTop: -rand }), children: [_jsxs("svg", { width: Math.abs(a[0] - b[0]) + 2 * rand, height: Math.abs(a[1] - b[1]) + 2 * rand, "aria-hidden": "true", children: [_jsx("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], strokeDasharray: el.gestrichelt ? "6 5" : undefined, pathLength: el.gestrichelt ? undefined : 1, className: el.gestrichelt ? undefined : "waechst" }), el.spitze !== false && _jsx("polygon", { points: spitze(a, b) })] }), el.text && (
                // Beside a steep arrow, not across it (test Z1: the label lay on the arrow).
                _jsx("span", { className: `brett-pfeil-text${marke(a, b)}`, style: { left: (a[0] + b[0]) / 2, top: (a[1] + b[1]) / 2 }, children: _jsx(Text, { text: el.text }) }))] }));
    },
    pfad: ({ el }) => (_jsx("div", { className: "brett-el brett-pfad", "data-id": el.id, style: lage(el, { width: px(el.b), height: px(el.h) }), children: PFAD_OK.test(el.d) && (_jsx("svg", { viewBox: "0 0 100 100", preserveAspectRatio: "none", "aria-hidden": "true", children: _jsx("path", { d: el.d, vectorEffect: "non-scaling-stroke", strokeDasharray: el.gestrichelt ? "6 5" : undefined, pathLength: el.gestrichelt || el.fuellen ? undefined : 1, className: el.fuellen ? "gefuellt" : el.gestrichelt ? undefined : "waechst" }) })) })),
    tafel: ({ el }) => _jsx(TafelKarte, { el: el, style: lage(el, { width: px(el.b), height: px(el.h) }) }),
    applet: ({ el }) => _jsx(RahmenKarte, { el: el, art: "applet", style: lage(el, { width: px(el.b), height: px(el.h) }) }),
    lektion: ({ el }) => _jsx(LektionKachel, { el: el, style: lage(el, { width: px(el.b), height: px(el.h) }) }),
    // Grows at the bottom with its lines (0.8.21, A1): `h` is only its least height.
    loesungsblatt: ({ el }) => _jsx(LoesungsblattKachel, { el: el, style: lage(el, { width: px(el.b), minHeight: px(el.h) }) }),
    notiz: lazy(() => import("./kacheln/Notiz")),
    brett: lazy(() => import("./kacheln/Whiteboard")),
    gruppe: ({ el }) => (_jsx("div", { className: `brett-el brett-gruppe${farbe(el.farbe) ? " gefaerbt" : ""}`, "data-id": el.id, style: lage(el, { width: px(el.b), height: px(el.h) }), children: _jsx("span", { className: "brett-gruppe-titel", children: el.titel ?? GRUPPE }) })),
    pdf: ({ el }) => _jsx(PdfKachel, { el: el, style: lage(el, { width: px(el.b), height: px(el.h) }) }),
    ausschnitt: ({ el }) => _jsx(AusschnittKarte, { el: el, style: lage(el, { width: px(el.b), height: px(el.h) }) }),
    bild: ({ el }) => _jsx(BildKachel, { el: el, style: lage(el, { width: px(el.b), height: px(el.h) }) }),
    frage: ({ el }) => _jsx(FrageKarte, { el: el, style: lage(el, { width: px(el.b), minHeight: px(el.h) }) }),
    // The tiles of 0.6: placeholders until their pieces draw them (I1, I2, A4); `rechnung` is drawn (A3).
    rechnung: ({ el }) => (
    // The room the core guesses for it (`bretter::kurz`): 40 wide, a title and four units per line.
    _jsx(RechnungKachel, { el: el, style: lage(el, { width: px(el.b ?? 40), minHeight: px(el.zeilen.length * 4 + 3) }) })),
    graph: ({ el }) => _jsx(GraphKachel, { el: el, style: lage(el, { width: px(el.b), height: px(el.h) }) }),
    tabelle: ({ el }) => _jsx(TabelleKachel, { el: el, style: lage(el, { width: px(el.b), height: px(el.h) }) }),
    dreid: ({ el }) => {
        const style = lage(el, { width: px(el.b), height: px(el.h) });
        return (_jsx(Suspense, { fallback: _jsx(Platzhalter, { id: el.id, art: "dreid", name: "3D-Modell wird geladen \u2026", style: style }), children: _jsx(DreidKachel, { el: el, style: style }) }));
    },
    strich: ({ el }) => _jsx(StrichKachel, { el: el, style: { color: farbe(el.farbe) } }),
};
/**
 * One element through its row of the table. Every new state from the core is fresh JSON, so equal
 * content counts as unchanged: a block step renders only the tiles it touches (audit 0.6, finding 2).
 */
export const Karte = memo(function Karte({ el }) {
    // Unknown arts come in `fremde`; this guard only keeps a malformed state from crashing the board.
    if (!Object.hasOwn(KARTEN, el.art))
        return null;
    const Bauteil = KARTEN[el.art];
    return _jsx(Bauteil, { el: el });
}, (a, b) => a.el === b.el || JSON.stringify(a.el) === JSON.stringify(b.el));
/**
 * The place at the top right corner of every tile (0.7, G3): what fills the slot `kachel` shows
 * there. In the layer above the tiles, from their measured boxes, since a text or a formula has no
 * size of its own; pen strokes have none. Nothing in the DOM while the slot is empty. A sketch or
 * box with its parts is one tile: one place, at the corner of its frame (test Z1d, E5: nine flags in one box).
 */
// Memo: the board renders with every frame of a pan, and finding the sketches runs over all tiles.
// `nur`: on the board only the chosen tile shows its place (3. 12.); null = none chosen, none shown.
export const KachelPlaetze = memo(function KachelPlaetze({ elemente, kisten, brett, nur }) {
    if (!gefuellt("kachel"))
        return null;
    const teil = skizzeVon(elemente);
    const rahmen = new Map(skizzen(elemente, kisten).map(({ id, kiste }) => [id, umSkizze(kiste)]));
    return (_jsx(_Fragment, { children: elemente.map((el) => {
            const k = el.art !== "strich" && !teil.has(el.id) && (nur === undefined || nur === el.id) && (rahmen.get(el.id) ?? kisten.get(el.id));
            return k ? (
            // The click is the part's, not the start of a pan.
            _jsx("div", { className: "brett-kachel-platz", "data-fuer": el.id, style: { left: k.x + k.b, top: k.y }, onPointerDown: (e) => e.stopPropagation(), children: _jsx(Steckplatz, { platz: "kachel", el: el, brett: brett }) }, el.id)) : null;
        }) }));
});
