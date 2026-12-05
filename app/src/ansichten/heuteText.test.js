import { describe, expect, it } from "vitest";
import { checkoutVorschlag, checkoutZiel, einstiegHinweis, weiterText } from "./heuteText";
const leer = {
    fortsetzung: null,
    letzte_sitzung: null,
    tage_seit_letzter_lernsitzung: null,
    sicherer_einstieg: false,
    weiter: null,
    checkout: { vorschlag: "", lektion: null, schritt: null },
    lerntag: "2026-11-27",
    whiteboard: null,
    todos: [],
    ruhe: false,
    startfrage: null,
    checkin_faellig: false,
    dein_tag: [],
    fristen: [],
};
const weiter = { lektion: "L1", titel: "Feder", schritt: "s-c", nummer: 3, schritte: 5, sicher: false };
describe("heuteText", () => {
    it("asks to pick a lesson when there is nothing to continue", () => {
        expect(weiterText(leer)).toBe("Lektion wählen");
        expect(einstiegHinweis(leer)).toBeNull();
        expect(checkoutVorschlag(leer)).toBe("");
    });
    it("names lesson and step n/m", () => {
        expect(weiterText({ ...leer, weiter })).toBe("Weiter bei Schritt 3/5");
        expect(weiterText({ ...leer, weiter: { ...weiter, schritte: 0 } })).toBe("Weiterlernen");
    });
    it("explains the safe start after a break, and only then", () => {
        expect(einstiegHinweis({ ...leer, weiter })).toBeNull();
        expect(einstiegHinweis({ ...leer, weiter: { ...weiter, sicher: true } })).toMatch(/Pause/);
    });
    it("takes the pre-filled check-out from the core", () => {
        const h = {
            ...leer,
            weiter: { ...weiter, schritt: "s-a", sicher: true },
            checkout: { vorschlag: "T wächst mit √m.", lektion: "L1", schritt: "s-c" },
        };
        expect(checkoutVorschlag(h)).toBe("T wächst mit √m.");
        expect(checkoutZiel(h)).toEqual({ lektion: "L1", schritt: "s-c" });
    });
});
