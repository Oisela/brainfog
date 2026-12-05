import { beforeEach, describe, expect, it } from "vitest";
import { EINGABE_MAX, entwurfKontext, kuerzeEingabe, leseKontext, loescheLektionKontext, mische, setzeKontext, setzeKontextZurueck, } from "./kontext";
beforeEach(setzeKontextZurueck);
describe("kontext store", () => {
    it("starts empty", () => {
        expect(leseKontext()).toEqual({
            ansicht: "",
            lektion: null,
            schritt: null,
            stufe: null,
            letzte_eingabe: null,
        });
    });
    it("merges partial updates and keeps the rest", () => {
        setzeKontext({ ansicht: "lernen" });
        setzeKontext({ lektion: "01ABC", schritt: "s-eins", stufe: "H" });
        setzeKontext({ letzte_eingabe: "2,5 m/s" });
        expect(leseKontext()).toEqual({
            ansicht: "lernen",
            lektion: "01ABC",
            schritt: "s-eins",
            stufe: "H",
            letzte_eingabe: "2,5 m/s",
        });
    });
    it("undefined keeps a field, null and empty string clear it", () => {
        setzeKontext({ lektion: "01ABC", schritt: "s-eins", stufe: "C" });
        setzeKontext({ lektion: undefined, schritt: null, stufe: "" });
        expect(leseKontext().lektion).toBe("01ABC");
        expect(leseKontext().schritt).toBeNull();
        expect(leseKontext().stufe).toBeNull();
    });
    it("clears all lesson fields but keeps the view", () => {
        setzeKontext({ ansicht: "lernen", lektion: "01ABC", schritt: "s-eins", stufe: "A", letzte_eingabe: "x" });
        loescheLektionKontext();
        expect(leseKontext()).toEqual({
            ansicht: "lernen",
            lektion: null,
            schritt: null,
            stufe: null,
            letzte_eingabe: null,
        });
    });
    it("hands out copies", () => {
        setzeKontext({ ansicht: "heute" });
        const k = leseKontext();
        k.ansicht = "veraendert";
        expect(leseKontext().ansicht).toBe("heute");
    });
    it("mische does not change its input", () => {
        const alt = leseKontext();
        const neu = mische(alt, { ansicht: "faecher" });
        expect(alt.ansicht).toBe("");
        expect(neu.ansicht).toBe("faecher");
    });
});
describe("kuerzeEingabe", () => {
    it("leaves short input alone", () => {
        expect(kuerzeEingabe("kurz")).toBe("kurz");
    });
    it("cuts long input by characters, not UTF-16 units", () => {
        const lang = "µ".repeat(EINGABE_MAX + 10);
        const kurz = kuerzeEingabe(lang);
        expect(Array.from(kurz)).toHaveLength(EINGABE_MAX + 1);
        expect(kurz.endsWith("…")).toBe(true);
        const emoji = "𝛼".repeat(EINGABE_MAX + 1);
        expect(kuerzeEingabe(emoji)).not.toMatch(/[\ud800-\udbff]$/);
    });
    it("is applied to letzte_eingabe when storing", () => {
        setzeKontext({ letzte_eingabe: "a".repeat(EINGABE_MAX * 2) });
        expect(Array.from(leseKontext().letzte_eingabe ?? "")).toHaveLength(EINGABE_MAX + 1);
    });
});
describe("entwurfKontext", () => {
    const x = { ansicht: "lernen", lektion: "X", schritt: "s-1", stufe: "H", letzte_eingabe: "1" };
    const y = { ansicht: "lernen", lektion: "Y", schritt: "s-2", stufe: "C", letzte_eingabe: null };
    it("starts a new draft with the current context", () => {
        expect(entwurfKontext(null, "", y)).toEqual(y);
        expect(entwurfKontext(x, "", y)).toEqual(y);
        expect(entwurfKontext(x, "  \n", y)).toEqual(y);
    });
    it("keeps the context of a running draft", () => {
        expect(entwurfKontext(x, "Halber Satz", y)).toEqual(x);
    });
    it("falls back to the current context without a snapshot", () => {
        expect(entwurfKontext(null, "Text", y)).toEqual(y);
    });
});
