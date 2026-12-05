import { describe, expect, it } from "vitest";
import { bilanz, lerntInLektion, messwertText } from "./spieler-darstellung";
import { stand } from "./testdaten";
function schritt(teil) {
    return {
        id: "s",
        titel: "",
        erklaerung: null,
        erklaerung_verfuegbar: false,
        frage: { text: "?", art: "zahl", optionen: [] },
        tor: "keins",
        versuch_moeglich: false,
        ergebnis: null,
        meldung: null,
        rueckfrage: null,
        vergleich_offen: false,
        geloest: false,
        hinweise: [],
        hinweis_stufen: 0,
        hinweis_verfuegbar: false,
        loesung: null,
        loesung_verfuegbar: false,
        checks: [],
        wette: null,
        bilder: [],
        woran_frage: false,
        fehler_satz: null,
        ...teil,
    };
}
describe("bilanz", () => {
    it("counts alone, with help and open, and skips steps without a question", () => {
        const b = bilanz([
            schritt({ geloest: true, ergebnis: "richtig" }),
            schritt({ geloest: true, ergebnis: "richtig", hinweise: ["h"] }),
            schritt({ geloest: true, ergebnis: null, loesung: "x" }),
            schritt({ geloest: false }),
            schritt({ frage: null, geloest: false }),
        ]);
        expect(b).toEqual({ allein: 1, mitHilfe: 2, offen: 1 });
    });
    it("a correct answer that opened the solution by itself still counts as alone (UI-Test 29. 10.)", () => {
        expect(bilanz([schritt({ geloest: true, ergebnis: "richtig", loesung: "Lösungsweg" })])).toEqual({
            allein: 1,
            mitHilfe: 0,
            offen: 0,
        });
    });
    it("a placed bet is a prediction, not a task, and does not count", () => {
        const wette = { frage: "Was passiert?", optionen: [], gewettet: 0 };
        expect(bilanz([schritt({ frage: null, wette, geloest: false })])).toEqual({ allein: 0, mitHilfe: 0, offen: 0 });
    });
    it("looking at the solution before answering, or a wrong self comparison, is help", () => {
        const b = bilanz([
            schritt({ geloest: true, ergebnis: "falsch", loesung: "x" }),
            schritt({ geloest: true, ergebnis: null, loesung: "x" }),
        ]);
        expect(b).toEqual({ allein: 0, mitHilfe: 2, offen: 0 });
    });
});
describe("messwertText", () => {
    it("keeps four significant digits in German notation", () => {
        expect(messwertText(1.2345678901234567)).toBe("1,235");
        expect(messwertText(0.30000000000000004)).toBe("0,3");
        expect(messwertText(1234.5678)).toBe("1.235");
        expect(messwertText(0)).toBe("0");
    });
    it("switches to powers of ten for very large or small values", () => {
        expect(messwertText(6.02214076e23)).toBe("6,022 · 10^23");
        expect(messwertText(1.6e-19)).toBe("1,6 · 10^-19");
    });
});
describe("lerntInLektion", () => {
    it("is true while a lesson is under way", () => {
        expect(lerntInLektion(stand())).toBe(true);
    });
    it("is false without a lesson, in its own pause and at its end", () => {
        const am = (phase) => {
            const s = stand();
            return lerntInLektion({ ...s, ansicht: { ...s.ansicht, phase } });
        };
        expect(lerntInLektion(null)).toBe(false);
        expect(lerntInLektion(stand({ pause: true }))).toBe(false);
        expect(am("bereit")).toBe(false);
        expect(am("beendet")).toBe(false);
    });
});
