import { describe, expect, it } from "vitest";
import { datumText, hatFortschritt, heutigesZiel, nieGefragt, kapitelVon, naechsterIndex, naechstesThema, stufenKlasse, stufenZeichen, themaNummer, themenStand, wirkungSatz, } from "./faecher-darstellung";
describe("wirkungSatz", () => {
    it("states the effect", () => {
        expect(wirkungSatz("Grenzwerte", "A")).toBe("Thema Grenzwerte rückt auf A");
        expect(wirkungSatz("Grenzwerte", "A?")).toBe("Thema Grenzwerte rückt auf A?");
    });
});
describe("naechsterIndex", () => {
    it("moves and stops at the ends", () => {
        expect(naechsterIndex(0, 1, 3)).toBe(1);
        expect(naechsterIndex(2, 1, 3)).toBe(2);
        expect(naechsterIndex(0, -1, 3)).toBe(0);
        expect(naechsterIndex(1, -1, 3)).toBe(0);
        expect(naechsterIndex(0, 1, 0)).toBe(0);
    });
});
describe("subject cards", () => {
    const t = (id, kapitel, nr, stufe = null, kt = null) => ({
        id,
        titel: id,
        kapitel,
        kapitel_titel: kt,
        nr,
        stufe,
    });
    it("groups topics by chapter and names untitled ones", () => {
        const k = kapitelVon([t("a", 1, "1", null, "Gitter"), t("b", 1, "2"), t("c", 2, "1"), t("d", null, null)]);
        expect(k.map((x) => [x.schluessel, x.titel, x.themen.map((y) => y.id)])).toEqual([
            ["1", "Gitter", ["a", "b"]],
            ["2", "Kapitel 2", ["c"]],
            ["ohne", "Weitere Themen", ["d"]],
        ]);
        expect(kapitelVon([t("x", null, null)])[0].titel).toBe("Themen");
    });
    it("numbers topics as chapter.nr", () => {
        expect(themaNummer({ kapitel: 2, nr: "3" })).toBe("2.3");
        expect(themaNummer({ kapitel: null, nr: "3" })).toBe("3");
        expect(themaNummer({ kapitel: 2, nr: null })).toBe("");
    });
    it("counts topics per stage and finds the next one", () => {
        const themen = [t("a", 1, "1", "A"), t("b", 1, "2", "H"), t("c", 1, "3", null), t("d", 1, "4", "A?")];
        expect(themenStand(themen)).toEqual({ a: 1, av: 1, h: 1, c: 0, offen: 1, gesamt: 4 });
        expect(naechstesThema(themen)?.id).toBe("b");
        expect(naechstesThema([t("a", 1, "1", "A")])).toBeNull();
    });
    it("maps stages to classes and letters", () => {
        expect(stufenKlasse("A?")).toBe("av");
        expect(stufenKlasse(null)).toBe("offen");
        expect(stufenZeichen(null)).toBe("–");
    });
    it("writes dates", () => {
        expect(datumText("2026-11-13")).toBe("Fr 13. 11. 2026");
    });
});
describe("hatFortschritt", () => {
    const v = (c) => ({ c, h: 0, a_vorlaeufig: 0, a: 0, offen: 1 });
    it("is false while no topic has a stage or a staged object", () => {
        expect(hatFortschritt([{ stufe: null, verteilung: v(0) }])).toBe(false);
        expect(hatFortschritt([])).toBe(false);
    });
    it("is true as soon as one object moved", () => {
        expect(hatFortschritt([{ stufe: null, verteilung: v(1) }])).toBe(true);
        expect(hatFortschritt([{ stufe: "C", verteilung: v(0) }])).toBe(true);
    });
});
describe("heutigesZiel", () => {
    const t = (id, stufe) => ({ id, titel: id, kapitel: 1, kapitel_titel: null, nr: "1", stufe });
    it("takes the next topic of the first subject that has one", () => {
        const z = heutigesZiel([
            { id: "fertig", themen: [t("a", "A")] },
            { id: "e4", themen: [t("b", "A"), t("c", "H")] },
        ]);
        expect(z?.fach.id).toBe("e4");
        expect(z?.thema.id).toBe("c");
        expect(heutigesZiel([{ id: "x", themen: [] }])).toBeNull();
    });
});
describe("nieGefragt", () => {
    it("matches topics by id or title, ignoring case", () => {
        const themen = [
            { id: "T1", titel: "Gitter" },
            { id: "T2", titel: "Miller-Indizes" },
            { id: "T3", titel: "Fermigas" },
        ];
        expect(nieGefragt(themen, ["t1", " miller-indizes "]).map((t) => t.id)).toEqual(["T3"]);
    });
});
