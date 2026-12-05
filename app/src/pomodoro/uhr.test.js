import { describe, expect, it } from "vitest";
import { MAX_SCHRITT_MS, restText, schritt, START } from "./uhr";
const MIN = 60_000;
const L = { arbeitMs: 25 * MIN, pauseMs: 5 * MIN };
/** Learning second by second. */
function lerne(uhr, sekunden) {
    let u = uhr;
    for (let i = 0; i < sekunden; i++)
        u = schritt(u, 1000, true, L);
    return u;
}
describe("schritt", () => {
    it("turns into a break after the work time, and only then", () => {
        expect(lerne(START, 25 * 60 - 1).phase).toBe("arbeit");
        expect(lerne(START, 25 * 60)).toEqual({ phase: "pause", vorbeiMs: 0 });
    });
    it("does not count while nobody learns", () => {
        const u = lerne(START, 60);
        const danach = schritt(u, 2 * MIN, false, L);
        expect(danach.phase === "arbeit" && danach.arbeitMs).toBe(MIN);
        expect(lerne(danach, 1)).toEqual({ phase: "arbeit", arbeitMs: MIN + 1000, ruheMs: 0 });
    });
    it("takes a rest as long as a break for one: the phase starts anew", () => {
        const u = lerne(START, 20 * 60);
        expect(schritt(u, 4 * MIN, false, L)).toMatchObject({ arbeitMs: 20 * MIN });
        expect(schritt(schritt(u, 4 * MIN, false, L), MIN, false, L)).toEqual(START);
        // A longer rest in pieces with learning in between is no break.
        const stueck = lerne(schritt(u, 4 * MIN, false, L), 1);
        expect(schritt(stueck, 4 * MIN, false, L)).toMatchObject({ arbeitMs: 20 * MIN + 1000 });
    });
    it("does not count a sleeping laptop as learning", () => {
        expect(schritt(START, 8 * 3_600_000, true, L)).toEqual({ phase: "arbeit", arbeitMs: MAX_SCHRITT_MS, ruheMs: 0 });
    });
    it("ends a break after its length, whatever happens meanwhile", () => {
        const pause = { phase: "pause", vorbeiMs: 0 };
        expect(schritt(pause, 4 * MIN, true, L)).toEqual({ phase: "pause", vorbeiMs: 4 * MIN });
        expect(schritt(pause, 5 * MIN, false, L)).toEqual(START);
    });
    it("never starts a break when the breaks are off", () => {
        expect(schritt(START, 99 * MIN, true, null)).toEqual(START);
        expect(schritt({ phase: "pause", vorbeiMs: 0 }, 1000, true, null)).toEqual(START);
    });
});
describe("texts", () => {
    it("counts the rest down and never below zero", () => {
        expect(restText(5 * MIN)).toBe("5:00");
        expect(restText(247_500)).toBe("4:08");
        expect(restText(-5)).toBe("0:00");
    });
});
