import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
// How the whiteboard looks after test Z1 (0.7, Z1-A1): tiles with frame and title, labels off
// arrows and formulas, no line break before a comma, a legend that reads.
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { beschriftung } from "./geometrie";
import { AbgehaktKontext, BrettKontext, Karte, RahmenKontext, rahmenTitel, skizzen, skizzeVon, teilEinerSkizze, Text } from "./karten";
import { entzerre } from "./geometrie";
import { graphPunkt, legende } from "./kacheln/Graph";
import { abgehakt, teileDerKacheln } from "./block";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const brett = (elemente) => ({ id: "b", titel: "Probe", elemente, fremde: [], verbindungen: [], schritte: [], gemeldet: [] });
const SKIZZE = { art: "pfad", id: "s", d: "M0 0L100 100", x: 10, y: 20, b: 40, h: 20, wer: "tutor" };
const ELEMENTE = [
    { art: "formel", id: "f", formel: "$dU = T\\,dS - p\\,dV$", x: 0, y: 0, wer: "tutor" },
    { art: "text", id: "m", text: "Merke: U hängt von S und V ab.", x: 0, y: 8, wer: "tutor" },
    SKIZZE,
    // Labels at the drawing: inside it, and right beside it at half height (as the core lays them).
    { art: "text", id: "q", text: "Q", x: 30, y: 30, wer: "tutor" },
    { art: "text", id: "w", text: "Wärme rein", x: 51, y: 29, wer: "tutor" },
    { art: "pfeil", id: "p", von: [20, 38], nach: [20, 22], wer: "tutor" },
    { art: "text", id: "h", text: "Thermodynamik", groesse: "gross", x: 0, y: 50, wer: "tutor" },
    { art: "formel", id: "i", formel: "$x$", x: 0, y: 60, wer: "ich" },
];
let host = null;
afterEach(() => {
    host?.remove();
    host = null;
});
function zeichne(elemente) {
    host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(_jsx(BrettKontext.Provider, { value: brett(elemente), children: _jsx(RahmenKontext.Provider, { value: rahmenTitel(elemente), children: elemente.map((el) => (_jsx(Karte, { el: el }, el.id))) }) })));
    return (id) => host.querySelector(`[data-id="${id}"]`);
}
describe("Aussehen des Whiteboards (Z1-A1)", () => {
    it("puts the tutor's formula and note on a tile with frame and title, not a label, a heading or his own", () => {
        const el = zeichne(ELEMENTE);
        expect(el("f").classList).toContain("brett-gerahmt");
        expect(el("f").dataset.titel).toBe("Formel");
        expect(el("m").dataset.titel).toBe("Merksatz");
        // The title is drawn by the style sheet: what the tile reads stays its content.
        expect(el("m").textContent).toBe("Merke: U hängt von S und V ab.");
        for (const id of ["q", "w", "h", "i"])
            expect(el(id).classList, id).not.toContain("brett-gerahmt");
    });
    it("titles a note by the part of the block it shows, not every text „Merksatz“ (test Z1b)", () => {
        const satz = { art: "text", id: "satz", text: "Satz: …", x: 0, y: 0, wer: "tutor" };
        const idee = { art: "text", id: "idee", text: "Idee: …", x: 0, y: 8, wer: "tutor" };
        const frei = { art: "text", id: "frei", text: "Noch etwas", x: 0, y: 16, wer: "tutor" };
        const verlauf = [
            { art: "wb_block", block: "B", brett: "b", kacheln: ["satz", "idee", "frei"], erklaerart: "satz_beweis", schritte: [{ kachel: "satz", teil: "satz" }, { kachel: "idee", teil: "idee" }, { kachel: "frei", teil: "beweis" }] },
        ];
        const titel = rahmenTitel([satz, idee, frei], teileDerKacheln(verlauf));
        expect([...titel]).toEqual([["satz", "Satz"], ["idee", "Idee"], ["frei", "Merksatz"]]);
    });
    it("frames a formula with marks, laid as a line alone in its calculation (#545), but not two lines of one", () => {
        const el = zeichne([
            { art: "zeile", id: "z", rechnung: "f-1", formel: "$\\htmlClass{t-p}{p}\\,V = n R T$", x: 0, y: 0, wer: "tutor" },
            { art: "zeile", id: "r1", rechnung: "r", formel: "$a = b$", x: 0, y: 20, wer: "tutor" },
            { art: "zeile", id: "r2", rechnung: "r", formel: "$b = c$", x: 0, y: 24, wer: "tutor" },
        ]);
        expect(el("z").classList).toContain("brett-gerahmt");
        expect(el("z").dataset.titel).toBe("Formel");
        for (const id of ["r1", "r2"])
            expect(el(id).classList, id).not.toContain("brett-gerahmt");
    });
    it("frames a sketch around the drawing and all laid at it, so no label hangs out", () => {
        const kisten = new Map([
            ["f", { x: 0, y: 0, b: 200, h: 70 }],
            ["s", { x: 100, y: 200, b: 400, h: 200 }],
            // "Q" at the bottom edge, its letters below the drawing; the label beside it.
            ["q", { x: 300, y: 380, b: 20, h: 30 }],
            ["w", { x: 510, y: 290, b: 110, h: 30 }],
            ["p", { x: 188, y: 208, b: 24, h: 184 }],
        ]);
        expect(skizzen(ELEMENTE, kisten)).toEqual([{ id: "s", kiste: { x: 100, y: 200, b: 520, h: 210 } }]);
        // His own drawing gets none.
        expect(skizzen([{ ...SKIZZE, wer: "ich" }], kisten)).toEqual([]);
    });
    it("gives a path in a box no frame of its own: it follows its box (#567, abo-14b „Gas im Zylinder“)", () => {
        const elemente = [
            { art: "formel", id: "r", formel: "$dU = T\\,dS - p\\,dV$", x: 2, y: 2, wer: "tutor" },
            { art: "kasten", id: "k", titel: "Gas im Zylinder: Wärme rein, Kolben bewegt sich", x: 44, y: 2, b: 40, h: 25, wer: "tutor" },
            { art: "pfad", id: "zyl", d: "M0 0L100 100", x: 50, y: 8, b: 20, h: 15, wer: "tutor" },
            { art: "text", id: "kolben", text: "Kolben", x: 72, y: 10, wer: "tutor" },
        ];
        const kisten = new Map([
            ["r", { x: 20, y: 20, b: 480, h: 120 }],
            ["k", { x: 440, y: 20, b: 400, h: 250 }],
            ["zyl", { x: 500, y: 80, b: 200, h: 150 }],
            ["kolben", { x: 720, y: 100, b: 80, h: 24 }],
        ]);
        expect(skizzen(elemente, kisten)).toEqual([]);
        expect(skizzeVon(elemente)).toEqual(new Map([["zyl", "k"], ["kolben", "k"]]));
        // The calculation reaches into the box: the path is not pushed out of it, its box is no tile.
        const an = skizzeVon(elemente);
        const schub = entzerre(elemente.map((e) => ({ id: e.id, art: e.art, wer: e.wer, an: an.get(e.id), kiste: kisten.get(e.id) })));
        expect(schub.has("zyl")).toBe(false);
        expect(schub.has("kolben")).toBe(false);
        // Parts of a box are dragged as before.
        expect(teilEinerSkizze(elemente[3], elemente)).toBe(false);
    });
    it("does not drag a label of the tutor's sketch, as the path itself (#567: it jumped by the push again or became a „Merksatz“)", () => {
        expect(teilEinerSkizze(ELEMENTE[3], ELEMENTE)).toBe(true);
        expect(teilEinerSkizze(ELEMENTE[0], ELEMENTE)).toBe(false);
        // At his own drawing it stays his to move.
        const eigene = ELEMENTE.map((e) => (e.id === "s" ? { ...e, wer: "ich" } : e));
        expect(teilEinerSkizze(eigene[3], eigene)).toBe(false);
    });
    it("puts an arrow's label beside a steep arrow, above a flat one", () => {
        const el = zeichne([
            { art: "pfeil", id: "steil", von: [0, 10], nach: [0, 0], text: "E", wer: "tutor" },
            { art: "pfeil", id: "flach", von: [0, 0], nach: [10, 0], text: "v", wer: "tutor" },
        ]);
        expect(el("steil").querySelector(".brett-pfeil-text").classList).toContain("seitlich");
        expect(el("flach").querySelector(".brett-pfeil-text").classList).not.toContain("seitlich");
    });
    it("puts the label of a slanted arrow on the side its line does not cross (test Z1b: „k“, „einfallend“ lay on the line)", () => {
        const el = zeichne([
            // Falling to the right (abo-11 "k", abo-26 "einfallend"): the line runs through top left and bottom right.
            { art: "pfeil", id: "faellt", von: [6, 75], nach: [22, 85], text: "einfallend", wer: "tutor" },
            // Rising (abo-26 "reflektiert"): through top right and bottom left.
            { art: "pfeil", id: "steigt", von: [22, 85], nach: [38, 75], text: "reflektiert", wer: "tutor" },
            { art: "pfeil", id: "steil", von: [22, 85], nach: [30, 95], text: "gebrochen", wer: "tutor" },
        ]);
        const marke = (id) => [...el(id).querySelector(".brett-pfeil-text").classList];
        expect(marke("faellt")).toEqual(["brett-pfeil-text", "rechts"]);
        expect(marke("steigt")).toEqual(["brett-pfeil-text", "links"]);
        expect(marke("steil")).toEqual(["brett-pfeil-text", "seitlich", "oben"]);
    });
    it("lays a connection's label beside its line, off the tiles", () => {
        const a = { x: 0, y: 0, b: 200, h: 80 }, b = { x: 220, y: 0, b: 200, h: 80 }, c = { x: 0, y: 100, b: 200, h: 80 };
        // Steep: right of the line, centred on it.
        expect(beschriftung([100, 80], [100, 100], [30, 20], [a, c])).toEqual([104, 80]);
        // Flat between two tiles 20 px apart: above or below would lie on them, so it goes above both.
        const [x, y] = beschriftung([200, 40], [220, 40], [40, 20], [a, b]);
        expect(y + 20).toBeLessThanOrEqual(0);
        expect(x).toBe(190);
        // With room it stays at the line.
        expect(beschriftung([0, 300], [200, 300], [40, 20], [a, b])).toEqual([80, 276]);
        // Surrounded by a wide tile (Merksatz) and a narrower tile: picks the closer free side without covering either tile (0.7, Z4-A, point 17).
        const merksatz = { x: 100, y: 0, b: 360, h: 120 };
        const daneben = { x: 0, y: 0, b: 96, h: 120 };
        const [sx, sy] = beschriftung([98, 20], [98, 100], [40, 20], [daneben, merksatz]);
        for (const k of [daneben, merksatz])
            expect(sx < k.x + k.b && k.x < sx + 40 && sy < k.y + k.h && k.y < sy + 20).toBe(false);
        expect(sx + 40).toBeLessThanOrEqual(daneben.x);
    });
    it("keeps a formula and the comma after it on one line", () => {
        host = document.createElement("div");
        document.body.appendChild(host);
        const root = createRoot(host);
        act(() => root.render(_jsx(Text, { text: "Ist $A\\psi = \\lambda\\psi$ mit $\\psi \\neq 0$, dann gilt $\\lambda \\in \\mathbb{R}$." })));
        const zusammen = host.querySelectorAll(".brett-ohne-umbruch");
        expect(zusammen).toHaveLength(2);
        expect(zusammen[0].textContent?.endsWith(",")).toBe(true);
        expect(zusammen[1].textContent?.endsWith(".")).toBe(true);
        // Nothing is said twice.
        expect(host.textContent?.match(/,/g)).toHaveLength(1);
        expect(host.textContent?.startsWith("Ist ")).toBe(true);
    });
    it("draws a curve at least half as high as wide, also in a low tile", () => {
        const achse = { von: 0, bis: 10 };
        const p = graphPunkt({ art: "graph", id: "g", x: 0, y: 0, b: 60, h: 15, funktionen: [{ ausdruck: "x" }], x_achse: achse, y_achse: achse, regler: [{ name: "t", von: 0, bis: 1, wert: 0 }] }, [5, 5]);
        expect(p.svgH).toBeGreaterThanOrEqual(p.svgW / 2);
    });
    it("fades the board out under the head of the page Tutor, so old content does not run into it", () => {
        const stil = document.createElement("style");
        stil.textContent = readFileSync("src/brett/brett.css", "utf8");
        document.head.appendChild(stil);
        host = document.createElement("div");
        host.className = "tutor-whiteboard";
        host.style.setProperty("--wb-kopf-h", "48px");
        host.innerHTML = '<div class="brett-raum"></div>';
        document.body.appendChild(host);
        try {
            const raum = getComputedStyle(host.querySelector(".brett-raum"));
            expect(raum.getPropertyValue("mask-image") || raum.getPropertyValue("-webkit-mask-image")).toContain("linear-gradient");
        }
        finally {
            stil.remove();
        }
    });
    it("names a curve in the legend by its formula, not its raw expression", () => {
        expect(legende({ ausdruck: "x^2", name: "Parabel" })).toBe("Parabel");
        const tex = legende({ ausdruck: "-exp(-(x - vg*t)^2/4)" });
        expect(tex.startsWith("$") && tex.endsWith("$")).toBe(true);
        expect(tex).not.toContain("*");
        expect(tex).toContain("\\exp");
    });
    it("ticks off the stations of a red thread in the overview: a row of the table, or a tile (test point 22)", () => {
        const tabelle = { art: "tabelle", id: "t", titel: "Stationen", spalten: [{ name: "Station" }], zeilen: [["Hamilton"], ["Leiteroperatoren"], ["Niveaus"]], x: 0, y: 0, b: 30, h: 12, wer: "tutor" };
        const station = { art: "formel", id: "s3", formel: "$E_n$", x: 40, y: 0, wer: "tutor" };
        const verlauf = [
            { art: "wb_block", block: "B1", brett: "b", erklaerart: "roter_faden", kacheln: ["t", "s3"], schritte: [{ kachel: "t", teil: "ueberblick" }, { kachel: "s3", teil: "ueberblick" }] },
            // Ticked by the step itself, and by the ring of a step on the overview.
            { art: "wb_block", block: "B2", brett: "b", erklaerart: "roter_faden", kacheln: [], schritte: [{ kachel: "t", zeile: 0, teil: "abhaken" }, { kachel: "t", zeile: 1, teil: "station" }] },
            { art: "wb_block", block: "B3", brett: "b", erklaerart: "roter_faden", kacheln: [], schritte: [{ kachel: "t", teil: "abhaken", zeiger: [{ art: "kreis", stelle: { kachel: "t", zeile: 1 } }] }, { kachel: "s3", teil: "abhaken" }] },
        ];
        const haken = abgehakt(verlauf);
        expect([...haken].map(([k, z]) => [k, [...z]])).toEqual([["t", [0, 1]], ["s3", [-1]]]);
        // A station tile shows it in its title.
        expect(rahmenTitel([station], new Map(), haken).get("s3")).toBe("Formel ✓");
        host = document.createElement("div");
        document.body.appendChild(host);
        const root = createRoot(host);
        act(() => root.render(_jsx(AbgehaktKontext.Provider, { value: haken, children: _jsx(Karte, { el: tabelle }) })));
        const zeilen = [...host.querySelectorAll("tbody tr")];
        expect(zeilen.map((z) => z.classList.contains("abgehakt"))).toEqual([true, true, false]);
        expect(zeilen[0].textContent).toBe("✓Hamilton");
        act(() => root.unmount());
    });
});
