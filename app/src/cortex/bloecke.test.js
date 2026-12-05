import { describe, expect, it } from "vitest";
import { alleinText, blaetterVon, naechsteFrist, sitzenText, skriptText } from "./bloecke";
function aufgabe(teil) {
    return {
        herkunft: "blatt",
        titel: "Blatt 1, 1.1",
        lektion: null,
        pruefung: "B1",
        nr: "1.1",
        zweck: "koennen",
        stand: "offen",
        uebung: null,
        angabe: null,
        seite: null,
        ...teil,
    };
}
function frist(teil) {
    return {
        id: "x",
        art: "todo",
        titel: "Anmelden",
        tag: "2027-01-20",
        tage: 10,
        bis: null,
        ab: null,
        fach: "T3",
        fach_titel: "T3",
        fertig: null,
        gesamt: null,
        abhakbar: true,
        ...teil,
    };
}
describe("Themen als Blöcke", () => {
    it("counts the topics that sit", () => {
        expect(sitzenText([{ kaestchen: "sitzt" }, { kaestchen: "mit_hilfe" }, { kaestchen: "offen" }])).toBe("1 von 3 Themen sitzen");
        expect(sitzenText([{ kaestchen: "offen" }])).toBe("0 von 1 Thema sitzt");
    });
    it("counts only the tasks to master as alone", () => {
        const a = [
            aufgabe({ stand: "allein" }),
            aufgabe({ stand: "mit_hilfe" }),
            aufgabe({ zweck: "verstehen", stand: "allein" }),
        ];
        expect(alleinText(a)).toBe("1 von 2 allein");
        expect(alleinText([aufgabe({ zweck: "verstehen" })])).toBeNull();
    });
    it("names script pages and each sheet once", () => {
        expect(skriptText({ quelle: null, seiten: "12–18", titel: "Born" })).toBe("Skript S. 12–18");
        expect(skriptText({ quelle: "Sakurai", seiten: null, titel: "Born" })).toBe("Born");
        const b = blaetterVon([
            aufgabe({ titel: "Blatt 2, 2.1", pruefung: "B2" }),
            aufgabe({ titel: "Blatt 2, 2.3", pruefung: "B2" }),
            aufgabe({ herkunft: "altpruefung", titel: "Jänner, B2", pruefung: "A1" }),
        ]);
        expect(b).toEqual([{ id: "B2", titel: "Blatt 2" }]);
    });
    it("takes the nearest deadline of the subject, not an exam date", () => {
        const f = [
            frist({ id: "spaet", tage: 30 }),
            frist({ id: "pruefung", art: "termin", tage: 1 }),
            frist({ id: "anderes", fach: "T4", tage: 2 }),
            frist({ id: "bald", art: "blatt", tage: 4 }),
        ];
        expect(naechsteFrist(f, "T3")?.id).toBe("bald");
        expect(naechsteFrist(f, "E4")).toBeNull();
    });
});
