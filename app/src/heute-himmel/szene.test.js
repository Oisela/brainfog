import { describe, expect, it } from "vitest";
import { grussText, istMondzeit, stundeVon, uhrText } from "./szene";
describe("the weather line", () => {
    it("draws the moon by night", () => {
        expect(istMondzeit(5)).toBe(true);
        expect(istMondzeit(12)).toBe(false);
        expect(istMondzeit(21)).toBe(true);
    });
});
describe("the clock on the page", () => {
    it("reads hours and minutes", () => {
        const d = new Date(2026, 10, 2, 9, 5);
        expect(uhrText(d)).toBe("09:05");
        expect(stundeVon(d)).toBeCloseTo(9.083, 2);
    });
    it("greets by the time of day", () => {
        expect(grussText(4)).toBe("Noch wach?");
        expect(grussText(8)).toBe("Guten Morgen.");
        expect(grussText(14)).toBe("Schön, dass du da bist.");
        expect(grussText(20)).toBe("Guten Abend.");
        expect(grussText(23)).toBe("Noch wach?");
    });
});
