import { describe, expect, it } from "vitest";
import { artWort, baumZeilen, gebieteVon, sternFarbeVon, themaSterneVon, themaSternFarbe, themenWahlFuer, tiefeWort, umfeldVon, wertAnteil, wertText, zaehle, } from "./darstellung";
import { ansicht, FACH1, FACH2, knoten, stand } from "./testdaten";
const zeile = (id, ebene, begruendung = 0) => ({
    knoten: id,
    ebene,
    begruendung,
    schon_genannt: false,
});
describe("baumZeilen", () => {
    it("marks where an independent justification starts", () => {
        const z = baumZeilen([zeile("a", 1), zeile("b", 1), zeile("c", 1, 1)]);
        expect(z.map((x) => x.oder)).toEqual([false, false, true]);
    });
    it("compares only lines of the same parent", () => {
        // a has the premises x | y, then b (same justification as a) starts a new branch.
        const z = baumZeilen([zeile("a", 1), zeile("x", 2), zeile("y", 2, 1), zeile("b", 1), zeile("u", 2, 1)]);
        expect(z.map((x) => x.oder)).toEqual([false, false, true, false, false]);
    });
});
describe("zaehle", () => {
    it("counts per mastery", () => {
        const n = zaehle([knoten("a"), knoten("b", { beherrschung: "allein" }), knoten("c", { beherrschung: "allein" })]);
        expect(n).toEqual({ neu: 1, gesehen: 0, mit_hilfe: 0, allein: 2 });
    });
});
describe("words", () => {
    it("names kinds of nodes, also unknown ones", () => {
        expect(artWort("groessenordnung")).toBe("Größenordnung");
        expect(artWort("neuart")).toBe("neuart");
        expect(artWort(null)).toBe("Knoten");
    });
    it("names the ends of the axis", () => {
        expect(tiefeWort(0, 4)).toBe("Grundlagen");
        expect(tiefeWort(2, 4)).toBe("Stufe 2");
        expect(tiefeWort(4, 4)).toBe("Schlüsse");
        expect(tiefeWort(0, 0)).toBe("Grundlagen");
    });
});
describe("umfeldVon", () => {
    it("collects both chains", () => {
        const u = umfeldVon(knoten("a", { voraussetzungen: [zeile("v", 1)], haengt_an: ["n"] }));
        expect([...u.vor]).toEqual(["v"]);
        expect([...u.nach]).toEqual(["n"]);
    });
});
describe("areas behind the cloud", () => {
    it("are the subjects, and a new subject does not repaint the others", () => {
        const k = [knoten("a", { fach: "F1" }), knoten("b", { fach: "F2" }), knoten("c", { fach: null, thema: null })];
        const g = gebieteVon(k, [FACH2, FACH1]);
        expect(g.namen).toEqual(["E4", "Analysis"]);
        expect(k.map(g.von)).toEqual([0, 1, -1]);
    });
    it("are the chapters when only one subject is in view", () => {
        const k = [knoten("a", { thema: "T11" }), knoten("b", { thema: "T12" }), knoten("c", { thema: "T21" })];
        const g = gebieteVon(k, [FACH1, FACH2]);
        expect(g.namen).toEqual(["Kristalle", "Kapitel 2"]);
        expect(k.map(g.von)).toEqual([0, 0, 1]);
    });
    it("are the topics when there are no chapters, and need neither exam nor date", () => {
        const fach = {
            id: "F3",
            titel: "Espresso",
            kurz: null,
            themen: [
                { id: "A", titel: "Mahlen", nr: null, kapitel: null, kapitel_titel: null },
                { id: "B", titel: "Ziehen", nr: null, kapitel: null, kapitel_titel: null },
            ],
        };
        const g = gebieteVon([knoten("a", { fach: "F3", thema: "A" }), knoten("b", { fach: "F3", thema: "B" })], [fach]);
        expect(g.namen).toEqual(["Mahlen", "Ziehen"]);
    });
});
describe("0.8 star colors and topic values", () => {
    const ts = (anfangAllein, anfangHilfe, durchAllein = 0, durchHilfe = 0) => ({
        thema: "T11",
        staerke: 0,
        vertrauen: 0,
        knoten: 0,
        kaum: 0,
        wackelig: 0,
        sitzt: 0,
        schwaechste: [],
        anfang: { allein: anfangAllein, mit_hilfe: anfangHilfe, gesamt: anfangAllein + anfangHilfe, staerke: 0.5, zuletzt: null },
        durchgerechnet: { allein: durchAllein, mit_hilfe: durchHilfe, gesamt: durchAllein + durchHilfe, staerke: 0.5, zuletzt: null },
        wirkt: { arten: [], zeile: null },
    });
    it("classifies stars into allein, gefuehrt and offen (pale)", () => {
        expect(themaSternFarbe(null)).toBe("offen");
        expect(themaSternFarbe(ts(1, 0))).toBe("allein");
        expect(themaSternFarbe(ts(0, 1))).toBe("gefuehrt");
        expect(sternFarbeVon(knoten("a", { stand: stand({ koennen: "kaum", belege: 0 }) }))).toBe("offen");
        expect(sternFarbeVon(knoten("a", { stand: stand({ koennen: "kaum", belege: 0 }) }), ts(1, 0))).toBe("allein");
        expect(sternFarbeVon(knoten("a", { stand: stand({ koennen: "wackelig", belege: 1 }) }))).toBe("gefuehrt");
    });
    it("formats circle text and fill percentage", () => {
        expect(wertText(ts(0, 0).anfang)).toBe("noch offen");
        expect(wertAnteil(ts(0, 0).anfang)).toBe(0);
        expect(wertText(ts(3, 0).anfang)).toBe("3-mal");
        expect(wertAnteil(ts(3, 0).anfang)).toBe(100);
        expect(wertText(ts(1, 1).anfang)).toBe("1 von 2");
        expect(wertAnteil(ts(1, 1).anfang)).toBe(50);
    });
    it("creates pale topic stars only for topics without knowledge nodes", () => {
        const a = ansicht([knoten("a", { thema: "T11" })], [FACH1]);
        const sterne = themaSterneVon(a, "__alle__", "__alle__", new Set(["T11"]), "__alle__");
        expect(sterne.map((s) => s.thema)).toEqual(["T12", "T21"]);
        expect(sterne.every((s) => s.id.startsWith("thema:"))).toBe(true);
    });
    it("restricts topic choices to the entry's subject when known", () => {
        const fach2MitThema = {
            ...FACH2,
            themen: [{ id: "T99", titel: "Integrale", nr: "1", kapitel: null, kapitel_titel: null }],
        };
        const a = ansicht([], [FACH1, fach2MitThema]);
        expect(themenWahlFuer(a, "F1").map((t) => t.id)).toEqual(["T11", "T12", "T21"]);
        expect(themenWahlFuer(a, "F2").map((t) => t.id)).toEqual(["T99"]);
        expect(themenWahlFuer(a, null).map((t) => t.id)).toEqual(["T11", "T12", "T21", "T99"]);
    });
});
