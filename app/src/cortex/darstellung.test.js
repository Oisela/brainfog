import { describe, expect, it } from "vitest";
import { bereitText, formelblattErlaubt, naechsteStufe, rateAusEingabe, rateText, tagAusEingabe, tageText } from "./darstellung";
describe("Cortex: Darstellung", () => {
    it("a click goes one step down and from the last back to the top", () => {
        expect(naechsteStufe("muss")).toBe("behalten");
        expect(naechsteStufe("behalten")).toBe("nicht_vergessen");
        expect(naechsteStufe("nicht_vergessen")).toBe("muss");
    });
    it("writes and reads rates with a German comma", () => {
        expect(rateText(0.85)).toBe("0,85");
        expect(rateText(0.9)).toBe("0,90");
        expect(rateAusEingabe(" 0,85 ")).toEqual({ rate: 0.85 });
        expect(rateAusEingabe("0.7")).toEqual({ rate: 0.7 });
        expect(rateAusEingabe("0,6")).toEqual({ rate: 0.6 });
        for (const falsch of ["", "x", "0,8,5", "-0,8"])
            expect(rateAusEingabe(falsch)).toHaveProperty("fehler");
    });
    it("a formula sheet is allowed for a given or an own sheet only", () => {
        expect(formelblattErlaubt({ modus: "gestellt", text: null })).toBe(true);
        expect(formelblattErlaubt({ modus: "eigene", text: "A4" })).toBe(true);
        expect(formelblattErlaubt({ modus: "keine", text: null })).toBe(false);
        expect(formelblattErlaubt({ modus: null, text: "Buch" })).toBe(false);
        expect(formelblattErlaubt(null)).toBe(false);
    });
    it("says the ring as counts and the days until the exam", () => {
        expect(bereitText({ muss: 0, bereit: 0, gesehen: 0, tage_bis: null })).toBe("Noch kein Thema auf „muss ich wirklich können“.");
        expect(bereitText({ muss: 4, bereit: 1, gesehen: 3, tage_bis: 12 })).toBe("1 von 4 wichtigen Themen sitzen, 1 davon noch nie geübt.");
        expect(bereitText({ muss: 2, bereit: 2, gesehen: 2, tage_bis: 12 })).toBe("2 von 2 wichtigen Themen sitzen.");
        expect([tageText(null), tageText(-1), tageText(0), tageText(1), tageText(12)]).toEqual([
            null,
            "Prüfung vorbei",
            "Prüfung heute",
            "Prüfung morgen",
            "Prüfung in 12 Tagen",
        ]);
    });
    it("a weekday is empty, a free day or whole minutes", () => {
        expect(tagAusEingabe(" ")).toEqual({ minuten: null });
        expect(tagAusEingabe("0")).toEqual({ minuten: 0 });
        expect(tagAusEingabe("30")).toEqual({ minuten: 30 });
        expect(tagAusEingabe("1441")).toEqual({ minuten: 1441 });
        for (const falsch of ["-5", "1,5", "x"])
            expect(tagAusEingabe(falsch)).toHaveProperty("fehler");
    });
});
