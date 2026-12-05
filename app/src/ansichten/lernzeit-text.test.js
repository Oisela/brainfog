import { describe, expect, it } from "vitest";
import { dauerText, lernzeitText } from "./lernzeit-text";
const TAG = new Date(2026, 9, 29, 14, 0);
const ABEND = new Date(2026, 9, 29, 18, 0);
describe("lernzeitText", () => {
    it("says nothing during the day or without data, also with a daily limit", () => {
        expect(lernzeitText(null, ABEND)).toBeNull();
        expect(lernzeitText({ minuten: 95, grenze_min: null, erreicht: false }, TAG)).toBeNull();
        expect(lernzeitText({ minuten: 35, grenze_min: 60, erreicht: false }, TAG)).toBeNull();
    });
    it("in the evening says what was invested, and never compares it with a goal", () => {
        expect(lernzeitText({ minuten: 95, grenze_min: null, erreicht: false }, ABEND)).toBe("Heute 1 Std. 35 Min. gelernt");
        expect(lernzeitText({ minuten: 35, grenze_min: 60, erreicht: false }, ABEND)).toBe("Heute 35 Minuten gelernt");
    });
    it("stays silent on an evening without learning", () => {
        expect(lernzeitText({ minuten: 0, grenze_min: 60, erreicht: false }, ABEND)).toBeNull();
    });
    it("at the limit only suggests stopping, without numbers", () => {
        const text = lernzeitText({ minuten: 72, grenze_min: 60, erreicht: true }, TAG);
        expect(text).toBe("Für heute reicht’s – neue Lernpfade warten bis morgen");
        expect(text).not.toMatch(/\d/);
        expect(lernzeitText({ minuten: 72, grenze_min: 60, erreicht: true }, ABEND)).toBe("Heute 1 Std. 12 Min. gelernt. Für heute reicht’s – neue Lernpfade warten bis morgen");
    });
});
describe("dauerText", () => {
    it("reads like spoken time", () => {
        expect(dauerText(1)).toBe("1 Minute");
        expect(dauerText(59)).toBe("59 Minuten");
        expect(dauerText(60)).toBe("1 Std.");
        expect(dauerText(125)).toBe("2 Std. 5 Min.");
    });
});
