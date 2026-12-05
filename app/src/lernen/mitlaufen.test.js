// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { bringeInSicht, marke, mitlaufZiel, neueScrollPosition } from "./mitlaufen";
import { schritt } from "./testdaten";
describe("mitlaufZiel", () => {
    const basis = marke(schritt());
    it("brings a new step into view, also the first one after (re)opening", () => {
        expect(mitlaufZiel(null, basis)).toBe("schritt");
        expect(mitlaufZiel(basis, marke(schritt({ id: "s-weiter" })))).toBe("schritt");
    });
    it("follows a new hint, the solution and an explanation shown on demand", () => {
        expect(mitlaufZiel(basis, marke(schritt({ hinweise: ["a"] })))).toBe("hinweis");
        expect(mitlaufZiel(basis, marke(schritt({ loesung: "x" })))).toBe("loesung");
        const verdeckt = marke(schritt({ erklaerung: null }));
        expect(mitlaufZiel(verdeckt, marke(schritt({ erklaerung: "e" })))).toBe("erklaerung");
    });
    it("prefers the solution when it opens together with a hint", () => {
        expect(mitlaufZiel(basis, marke(schritt({ hinweise: ["a"], loesung: "x" })))).toBe("loesung");
    });
    it("stays put when nothing new appeared in the step (typing, a wrong answer)", () => {
        expect(mitlaufZiel(basis, marke(schritt({ ergebnis: "falsch" })))).toBeNull();
        expect(mitlaufZiel(basis, null)).toBeNull();
    });
});
describe("neueScrollPosition", () => {
    const spalte = { top: 100, bottom: 600 };
    it("puts the top of a new step at the top of the column", () => {
        expect(neueScrollPosition(spalte, { top: 900, bottom: 1300 }, 50, "anfang")).toBe(50 + 900 - 100 - 16);
        expect(neueScrollPosition(spalte, { top: 20, bottom: 80 }, 400, "anfang")).toBe(400 - 80 - 16);
    });
    it("scrolls as little as possible to show a hint or the solution", () => {
        // Below the visible part: its bottom edge comes up to the bottom of the column.
        expect(neueScrollPosition(spalte, { top: 650, bottom: 700 }, 0, "sichtbar")).toBe(700 - 600 + 16);
        // Above: its top edge comes down to the top.
        expect(neueScrollPosition(spalte, { top: 50, bottom: 90 }, 300, "sichtbar")).toBe(300 - 50 - 16);
    });
    it("does not move for something already fully visible", () => {
        expect(neueScrollPosition(spalte, { top: 200, bottom: 300 }, 10, "sichtbar")).toBeNull();
    });
    it("shows the beginning of a block taller than the column", () => {
        expect(neueScrollPosition(spalte, { top: 400, bottom: 1400 }, 0, "sichtbar")).toBe(400 - 100 - 16);
    });
    it("never scrolls above the start", () => {
        expect(neueScrollPosition(spalte, { top: 90, bottom: 120 }, 5, "anfang")).toBe(0);
        expect(neueScrollPosition(spalte, { top: 116, bottom: 150 }, 0, "anfang")).toBeNull();
    });
});
describe("bringeInSicht", () => {
    function aufbau() {
        document.body.innerHTML = `<div id="spalte"><article data-schritt="s-a"><h2>A</h2>
      <ol class="schritt-hinweise"><li>1</li><li id="neu">2</li></ol>
      <div class="schritt-loesung">L</div></article></div>`;
        const spalte = document.getElementById("spalte");
        const aufrufe = [];
        spalte.scrollTo = ((o) => aufrufe.push(o));
        spalte.getBoundingClientRect = () => ({ top: 0, bottom: 300 });
        return { spalte, aufrufe };
    }
    it("scrolls to the newest hint, smoothly unless motion is reduced", () => {
        const { spalte, aufrufe } = aufbau();
        document.getElementById("neu").getBoundingClientRect = () => ({ top: 400, bottom: 440 });
        bringeInSicht(spalte, "s-a", "hinweis", false);
        bringeInSicht(spalte, "s-a", "hinweis", true);
        expect(aufrufe).toEqual([
            { top: 440 - 300 + 16, behavior: "smooth" },
            { top: 440 - 300 + 16, behavior: "auto" },
        ]);
    });
    it("does nothing when the step is not in the column", () => {
        const { spalte, aufrufe } = aufbau();
        bringeInSicht(spalte, "s-fehlt", "schritt", false);
        expect(aufrufe).toEqual([]);
    });
});
