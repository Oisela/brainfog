import { describe, expect, it } from "vitest";
import { appletGruppen, appletThemen } from "./applets-darstellung";
const applet = (key, kapitel, themen, kapitel_titel = null) => ({
    key,
    titel: key,
    version: 1,
    kapitel,
    kapitel_titel,
    themen: Array.from({ length: themen }, (_, i) => ({ id: `${key}-${i}`, titel: `T${i}`, kapitel, nr: String(i + 1) })),
    kaputt: null,
});
describe("appletGruppen", () => {
    it("groups by chapter in chapter order, then topics without chapter, then no topic", () => {
        const gruppen = appletGruppen([
            applet("ohne-thema", null, 0),
            applet("drei", 3, 1),
            applet("ohne-kapitel", null, 1),
            applet("eins-a", 1, 1),
            applet("eins-b", 1, 2, "Mechanik"),
        ]);
        expect(gruppen.map((g) => [g.schluessel, g.titel, g.applets.map((a) => a.key)])).toEqual([
            ["1", "Mechanik", ["eins-a", "eins-b"]],
            ["3", "Kapitel 3", ["drei"]],
            ["ohne", "Weitere Themen", ["ohne-kapitel"]],
            ["ohne-thema", "Ohne Thema", ["ohne-thema"]],
        ]);
    });
    it("takes chapter titles from the subject first", () => {
        const gruppen = appletGruppen([applet("a", 2, 1, "Aus dem Applet")], new Map([[2, "Wellen"]]));
        expect(gruppen[0].titel).toBe("Wellen");
    });
    it("is empty without applets", () => {
        expect(appletGruppen([])).toEqual([]);
    });
});
describe("appletThemen", () => {
    it("joins topic numbers and titles", () => {
        expect(appletThemen(applet("a", 2, 2))).toBe("2.1 T0 · 2.2 T1");
        expect(appletThemen({ themen: [{ id: "x", titel: "Frei", kapitel: null, nr: null }] })).toBe("Frei");
    });
});
