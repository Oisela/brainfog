import { describe, expect, it } from "vitest";
import { verlaufZeilen } from "./verlauf";
const pdf = (seite, s = "rechts") => ({ art: "pdf", datei: "a.pdf", seite, s });
const applet = (key, s = "rechts") => ({ art: "applet", key, titel: key, s });
describe("the lines of the one history", () => {
    it("shows a run of the same entry once, as its newest, and marks it current", () => {
        const v = [applet("gauss"), applet("gauss"), pdf(2), pdf(2), pdf(3), applet("gauss")];
        expect(verlaufZeilen(v, (g) => g.s, [0])).toEqual([
            { pos: 1, aktuell: true },
            { pos: 3, aktuell: false },
            { pos: 4, aktuell: false },
            { pos: 5, aktuell: false },
        ]);
    });
    it("keeps two marks on the same page apart", () => {
        const mark = (text) => ({ art: "pdf", datei: "a.pdf", seite: 2, markiere: { text }, s: "rechts" });
        const bereich = { art: "pdf", datei: "a.pdf", seite: 2, markiere: { bereich: { x: 0.1, y: 0.2, b: 0.3, h: 0.1 } }, s: "rechts" };
        expect(verlaufZeilen([mark("Ansatz"), mark("Ergebnis")], (g) => g.s, [])).toHaveLength(2);
        expect(verlaufZeilen([mark("Ansatz"), bereich, bereich], (g) => g.s, [])).toHaveLength(2);
    });
    it("keeps the same entry on the other side apart", () => {
        const v = [pdf(2, "links"), pdf(2, "rechts")];
        expect(verlaufZeilen(v, (g) => g.s, [0, 1]).map((z) => z.pos)).toEqual([0, 1]);
    });
});
