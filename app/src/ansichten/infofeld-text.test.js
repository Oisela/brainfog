import { describe, expect, it } from "vitest";
import { guthabenText, kurzDatum, planText, skalaText, spanneText, standText, tageText, terminLage, wetterText } from "./infofeld-text";
function termin(titel, von, vorbei = false) {
    return { titel, von, bis: null, vorbei };
}
describe("words of the info field", () => {
    it("names days and dates short", () => {
        expect(tageText(0)).toBe("heute");
        expect(tageText(1)).toBe("morgen");
        expect(tageText(13)).toBe("noch 13 Tage");
        expect(tageText(-3)).toBeNull();
        expect(kurzDatum("2026-11-03")).toBe("3. 11.");
    });
    it("says the plan in one quiet phrase without a number", () => {
        expect(planText("im_plan", "2026-10-01")).toBe("Im Plan");
        expect(planText("fertig", null)).toBe("Alles abgeschlossen");
        expect(planText("startet", "2026-11-03")).toBe("Lernbeginn am 3. 11.");
        expect(planText(null, null)).toBeNull();
        const hinten = planText("hinten", "2026-10-01");
        expect(hinten).toBe("Etwas hinter dem Plan");
        expect(hinten).not.toMatch(/\d/);
    });
    it("shows the credit in the form of the budget", () => {
        expect(guthabenText({ budget_usd: 10, ausgegeben_usd: 2.584, rest_usd: 7.416, zeitraum: null, budget_je_verbindung: {}, ausgegeben_je_verbindung: {} })).toBe("7,42 $ von 10 $");
        expect(guthabenText({ budget_usd: 2.5, ausgegeben_usd: 0, rest_usd: 2.5, zeitraum: null, budget_je_verbindung: {}, ausgegeben_je_verbindung: {} })).toBe("2,50 $ von 2,50 $");
        expect(guthabenText({ budget_usd: 5, ausgegeben_usd: 1, rest_usd: 4, zeitraum: "woche", budget_je_verbindung: {}, ausgegeben_je_verbindung: {} })).toBe("4,00 $ von 5 $ diese Woche");
        expect(guthabenText({ budget_usd: 5, ausgegeben_usd: 1, rest_usd: 4, zeitraum: "monat", budget_je_verbindung: {}, ausgegeben_je_verbindung: {} })).toBe("4,00 $ von 5 $ diesen Monat");
    });
    it("gives the weather in one line, also without a range", () => {
        const w = { grad: 12, text: "bewölkt", tief: 8, hoch: 14, art: "wolken", stunden: [], stand_tage: 0 };
        expect(wetterText(w)).toBe("12°, bewölkt, 8 bis 14°");
        expect(wetterText({ ...w, tief: null })).toBe("12°, bewölkt");
        expect(spanneText(w)).toBe("8 bis 14°");
        expect(spanneText({ ...w, hoch: null })).toBeNull();
        expect(wetterText({ ...w, grad: -3 })).toContain("-3°");
    });
    it("mentions an older state calmly", () => {
        expect(standText(0)).toBeNull();
        expect(standText(1)).toBe("Stand von gestern");
        expect(standText(4)).toBe("Stand von vor 4 Tagen");
    });
    it("lists what is still to come and keeps the field short", () => {
        const tag = [
            termin("Feiertag", null),
            termin("Frueh", "08:00", true),
            termin("Vorlesung", "10:15"),
            termin("Uebung", "12:00"),
            termin("Seminar", "14:00"),
            termin("Sprechstunde", "16:00"),
        ];
        expect(terminLage(tag)).toEqual({
            zeilen: ["Feiertag", "10:15 Vorlesung", "12:00 Uebung"],
            weitere: 2,
            leer: null,
        });
    });
    it("knows the difference between a free day and an evening after the last appointment", () => {
        expect(terminLage([]).leer).toBe("Heute keine Termine");
        expect(terminLage([termin("Frueh", "08:00", true)]).leer).toBe("Heute nichts mehr");
    });
    it("describes the scale for screen readers", () => {
        const ziel = {
            fach: "F",
            titel: "Fach",
            kurz: null,
            datum: "2026-11-13",
            start: "2026-10-01",
            tage_bis: 13,
            anteil: 0.704,
            lage: null,
        };
        expect(skalaText(ziel)).toBe("Zeitskala von 1. 10. bis 13. 11.: 70 Prozent der Zeit sind vorbei.");
    });
});
