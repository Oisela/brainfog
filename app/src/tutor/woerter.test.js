import { describe, expect, it } from "vitest";
import { schreibtZeile, zaehleWoerter } from "./woerter";
describe("zaehleWoerter", () => {
    it("counts runs of non-space characters, not spaces or breaks", () => {
        expect(zaehleWoerter("")).toBe(0);
        expect(zaehleWoerter("  \n ")).toBe(0);
        expect(zaehleWoerter("Eins")).toBe(1);
        expect(zaehleWoerter("  Das  ist\n\nein   Test. ")).toBe(4);
    });
    it("grows with a streamed prefix and never shrinks", () => {
        const text = "Der Brewster-Winkel hängt vom Brechungsindex ab.";
        let letzte = 0;
        for (let i = 0; i <= text.length; i++) {
            const n = zaehleWoerter(text.slice(0, i));
            expect(n).toBeGreaterThanOrEqual(letzte);
            letzte = n;
        }
        expect(letzte).toBe(6);
    });
});
describe("schreibtZeile", () => {
    it("says nothing before a word and counts after", () => {
        expect(schreibtZeile(null)).toBeNull();
        expect(schreibtZeile("")).toBeNull();
        expect(schreibtZeile("Hallo")).toBe("schreibt … 1 Wort");
        expect(schreibtZeile("a b c", "Hans")).toBe("Hans schreibt … 3 Wörter");
    });
});
