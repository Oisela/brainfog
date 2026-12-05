// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { gemerktAuf, merkeAuf, nachKlick } from "./klappen";
describe("klappen", () => {
    beforeEach(() => localStorage.clear());
    it("opens a closed list and its view; folds an open one in only where it is on screen", () => {
        const zu = { faecher: false, notizen: true };
        expect(nachKlick(zu, "faecher", false)).toEqual({ auf: { faecher: true, notizen: true }, oeffnen: true });
        expect(nachKlick(zu, "faecher", true)).toEqual({ auf: { faecher: true, notizen: true }, oeffnen: true });
        expect(nachKlick(zu, "notizen", false)).toEqual({ auf: zu, oeffnen: true });
        expect(nachKlick(zu, "notizen", true)).toEqual({ auf: { faecher: false, notizen: false }, oeffnen: false });
    });
    it("starts with both lists out and reads anything broken as the start", () => {
        expect(gemerktAuf()).toEqual({ faecher: true, notizen: true });
        merkeAuf({ faecher: false, notizen: true });
        expect(gemerktAuf()).toEqual({ faecher: false, notizen: true });
        localStorage.setItem("lern.leiste.auf", "nicht json");
        expect(gemerktAuf()).toEqual({ faecher: true, notizen: true });
        localStorage.setItem("lern.leiste.auf", JSON.stringify({ faecher: "ja" }));
        expect(gemerktAuf()).toEqual({ faecher: true, notizen: true });
    });
});
