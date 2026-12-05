import { describe, expect, it } from "vitest";
import { ALLE, kantenPfad, KNOTEN_B, KNOTEN_H, OHNE_FACH, rechneLayout, zeilenVon } from "./layout";
import { ansicht, FACH1, FACH2, knoten } from "./testdaten";
describe("rechneLayout", () => {
    it("is empty without nodes", () => {
        const l = rechneLayout(ansicht([]));
        expect(l.punkte.size).toBe(0);
        expect([l.breite, l.hoehe]).toEqual([0, 0]);
        expect(l.ebenen).toEqual([]);
    });
    it("puts foundations at the bottom and conclusions above them", () => {
        const l = rechneLayout(ansicht([
            knoten("a"),
            knoten("b", { tiefe: 1, folgt_aus: [["a"]] }),
            knoten("c", { tiefe: 2, folgt_aus: [["b"]] }),
        ]));
        const y = (id) => l.punkte.get(id).y;
        expect(y("c")).toBeLessThan(y("b"));
        expect(y("b")).toBeLessThan(y("a"));
        expect(l.ebenen.map((e) => e.tiefe)).toEqual([2, 1, 0]);
        expect(y("a") + KNOTEN_H).toBe(l.hoehe);
    });
    it("keeps all nodes of one depth in one band across the topics", () => {
        const l = rechneLayout(ansicht([
            knoten("a", { thema: "T11" }),
            knoten("b", { thema: "T11" }),
            knoten("c", { thema: "T12" }),
            knoten("d", { thema: "T12", tiefe: 1 }),
        ]));
        const band = l.ebenen.find((e) => e.tiefe === 0);
        for (const id of ["a", "b", "c"]) {
            const p = l.punkte.get(id);
            expect(p.y).toBeGreaterThanOrEqual(band.y0);
            expect(p.y + KNOTEN_H).toBeLessThanOrEqual(band.y1);
        }
        // Two of a depth in one topic stand on top of each other, not on top of the other topic.
        expect(l.punkte.get("a").x).toBe(l.punkte.get("b").x);
        expect(l.punkte.get("a").y).not.toBe(l.punkte.get("b").y);
        expect(l.punkte.get("c").x).toBeGreaterThanOrEqual(l.punkte.get("a").x + KNOTEN_B);
    });
    it("never lets two nodes overlap", () => {
        const liste = Array.from({ length: 113 }, (_, i) => knoten(`k${i}`, { thema: ["T11", "T12", "T21"][i % 3], tiefe: i % 5 }));
        const l = rechneLayout(ansicht(liste));
        expect(l.punkte.size).toBe(113);
        const orte = [...l.punkte.values()].map((p) => `${p.x}|${p.y}`);
        expect(new Set(orte).size).toBe(113);
        expect(rechneLayout(ansicht(liste))).toEqual(l);
    });
    it("groups topics by chapter and subject in the order of the core", () => {
        const l = rechneLayout(ansicht([knoten("a", { thema: "T21" }), knoten("b", { thema: "T11" }), knoten("c", { thema: "T12" })]));
        expect(l.spalten.map((s) => s.id)).toEqual(["T11", "T12", "T21"]);
        expect(l.spalten.map((s) => s.kurz)).toEqual(["1.1", "1.2", "2.1"]);
        expect(l.gruppen.map((g) => g.titel)).toEqual(["Kristalle", "Kapitel 2"]);
        const [g1, g2] = l.gruppen;
        expect(g1.x1).toBe(l.spalten[1].x1);
        expect(g2.x0).toBeGreaterThan(g1.x1);
    });
    it("names the subject in the groups once there are several", () => {
        const f2 = { ...FACH2, themen: [{ id: "T9", titel: "Reihen", nr: null, kapitel: null, kapitel_titel: null }] };
        const daten = ansicht([knoten("a"), knoten("b", { fach: "F2", thema: "T9" })], [FACH1, f2]);
        expect(rechneLayout(daten).gruppen.map((g) => g.titel)).toEqual(["E4 · Kristalle", "Analysis"]);
        expect(rechneLayout(daten, "F1").gruppen.map((g) => g.titel)).toEqual(["Kristalle"]);
    });
    it("gives nodes without a topic or subject their own column", () => {
        const daten = ansicht([knoten("a", { thema: null }), knoten("b", { fach: null, thema: null }), knoten("c")]);
        const l = rechneLayout(daten);
        expect(l.spalten.map((s) => s.titel)).toEqual(["Gitter", "Ohne Thema", "Ohne Thema"]);
        expect(l.gruppen.map((g) => g.titel)).toEqual(["Kristalle", "E4", "Ohne Fach"]);
    });
    it("filters by subject and drops the edges leaving it", () => {
        const daten = ansicht([knoten("a"), knoten("b", { fach: null, thema: null, tiefe: 1, folgt_aus: [["a"]] })], [FACH1]);
        expect(rechneLayout(daten, ALLE).kanten).toEqual([{ von: "a", nach: "b" }]);
        const f = rechneLayout(daten, "F1");
        expect([...f.punkte.keys()]).toEqual(["a"]);
        expect(f.kanten).toEqual([]);
        expect([...rechneLayout(daten, OHNE_FACH).punkte.keys()]).toEqual(["b"]);
    });
    it("draws a premise of several justifications once and skips a node's edge to itself", () => {
        const l = rechneLayout(ansicht([knoten("a"), knoten("b", { tiefe: 1, folgt_aus: [["a"], ["a", "b"]] })]));
        expect(l.kanten).toEqual([{ von: "a", nach: "b" }]);
    });
    it("keeps a thin band for a depth nothing stands on, so the axis stays true", () => {
        const l = rechneLayout(ansicht([knoten("a"), knoten("b", { tiefe: 2 })]));
        expect(l.ebenen.map((e) => e.tiefe)).toEqual([2, 1, 0]);
    });
    it("lists a pair of confusable nodes once", () => {
        const l = rechneLayout(ansicht([knoten("a", { verwechselbar: ["b"] }), knoten("b", { verwechselbar: ["a"] })]));
        expect(l.verwechslungen).toEqual([{ von: "a", nach: "b" }]);
    });
});
describe("kantenPfad", () => {
    it("runs from the top of the premise to the bottom of the conclusion", () => {
        const d = kantenPfad({ x: 0, y: 200 }, { x: 0, y: 0 });
        expect(d.startsWith(`M${KNOTEN_B / 2} 200C`)).toBe(true);
        expect(d.endsWith(`${KNOTEN_B / 2} ${KNOTEN_H}`)).toBe(true);
    });
    it("runs from side to side inside a cycle on one level", () => {
        expect(kantenPfad({ x: 0, y: 0 }, { x: 200, y: 0 })).toBe(`M${KNOTEN_B} ${KNOTEN_H / 2}L200 ${KNOTEN_H / 2}`);
        expect(kantenPfad({ x: 200, y: 0 }, { x: 0, y: 0 })).toBe(`M200 ${KNOTEN_H / 2}L${KNOTEN_B} ${KNOTEN_H / 2}`);
    });
});
describe("zeilenVon", () => {
    it("leaves a short title alone", () => {
        expect(zeilenVon("Debye-Modell")).toEqual(["Debye-Modell"]);
    });
    it("breaks at words", () => {
        expect(zeilenVon("Einstein-Modell der Gitterwärmekapazität")).toEqual(["Einstein-Modell der", "Gitterwärmekapazität"]);
    });
    it("ends after three lines with an ellipsis", () => {
        const z = zeilenVon("Simmons-Balluffi Leerstellen aus Probenlänge und Gitterkonstante bei hohen Temperaturen");
        expect(z).toHaveLength(3);
        expect(z[2].endsWith("…")).toBe(true);
    });
    it("cuts a word longer than a line", () => {
        const [z] = zeilenVon("Röntgenbeugungsverfahren");
        expect(z).toHaveLength(20);
        expect(z.endsWith("…")).toBe(true);
    });
});
