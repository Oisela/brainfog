// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { FEEDBACK_UI, MARKIERUNGEN_MAX, beschriftungFuer, elementUnter, entferne, fuegeHinzu, kuerze, rahmenAus, selektorFuer, setzeText, zielAusAuswahl, zielAusElement, } from "./markierung";
beforeEach(() => {
    document.body.innerHTML = "";
});
function baue(html) {
    document.body.innerHTML = html;
}
describe("selektorFuer", () => {
    it("anchors at the view's data attribute and finds the element again", () => {
        baue(`
      <div class="shell" data-ansicht="lernen">
        <main class="hauptbereich">
          <div class="denkfeld"><button class="knopf">Prüfen</button><button class="knopf">Senden</button></div>
        </main>
      </div>`);
        const senden = document.querySelectorAll("button")[1];
        const sel = selektorFuer(senden);
        expect(sel.startsWith('div[data-ansicht="lernen"]')).toBe(true);
        expect(sel).toContain(":nth-of-type(2)");
        expect(document.querySelector(sel)).toBe(senden);
    });
    it("prefers an id and a data-bauteil name", () => {
        baue(`<section id="tutor"><p>a</p><p>b</p></section><div data-bauteil="Stufenwahl"><span>x</span></div>`);
        const b = document.querySelectorAll("p")[1];
        expect(selektorFuer(b)).toBe("#tutor > p:nth-of-type(2)");
        const span = document.querySelector("span");
        expect(selektorFuer(span)).toBe('div[data-bauteil="Stufenwahl"] > span');
        expect(document.querySelector(selektorFuer(span))).toBe(span);
    });
    it("ignores generated ids", () => {
        baue(`<div id="r12345"><button aria-label="Sag hallo">x</button></div>`);
        const knopf = document.querySelector("button");
        const sel = selektorFuer(knopf);
        expect(sel).not.toContain("r12345");
        expect(document.querySelector(sel)).toBe(knopf);
    });
    it("stays short in deep trees", () => {
        baue("<div><div><div><div><div><div><div><b>tief</b></div></div></div></div></div></div></div>");
        const sel = selektorFuer(document.querySelector("b"));
        expect(sel.split(" > ").length).toBeLessThanOrEqual(5);
        expect(document.querySelector(sel)?.textContent).toBe("tief");
    });
});
describe("beschriftungFuer", () => {
    it("uses the label, else the text, cut short on one line", () => {
        baue(`<button aria-label="Stelle markieren">M</button><p>Ein   langer
      Text ${"x".repeat(200)}</p>`);
        expect(beschriftungFuer(document.querySelector("button"))).toBe("Stelle markieren");
        const p = beschriftungFuer(document.querySelector("p"));
        expect(p.startsWith("Ein langer Text x")).toBe(true);
        expect(Array.from(p).length).toBe(81);
        expect(beschriftungFuer(document.createElement("iframe"))).toBe("Applet (Rahmen)");
    });
});
describe("Markierungen", () => {
    const ziel = { rahmen: { x: 1, y: 2, b: 3, h: 4 } };
    it("numbers 1..n and renumbers after a delete", () => {
        let l = [];
        l = fuegeHinzu(l, ziel);
        l = fuegeHinzu(l, { ...ziel, ziel: "#b" });
        l = fuegeHinzu(l, { ...ziel, ziel: "#c" });
        l = setzeText(l, 3, "dritte");
        l = entferne(l, 1);
        expect(l.map((m) => [m.nr, m.ziel, m.text])).toEqual([
            [1, "#b", ""],
            [2, "#c", "dritte"],
        ]);
    });
    it("takes an element's box and a selection's quote", () => {
        baue(`<div data-ansicht="heute"><h2>Titel</h2></div>`);
        const h2 = document.querySelector("h2");
        const z = zielAusElement(h2);
        expect(z.ziel).toBe('div[data-ansicht="heute"] > h2');
        expect(z.beschriftung).toBe("Titel");
        const a = zielAusAuswahl("  E = mc²\n und mehr ", { x: 1, y: 2, b: 3, h: 4 }, h2);
        expect(a.zitat).toBe("E = mc² und mehr");
        expect(a.ziel).toBe(z.ziel);
    });
    it("rounds frames and never gives a negative size", () => {
        expect(rahmenAus({ left: 1.4, top: 2.6, width: -3, height: 10.5 })).toEqual({ x: 1, y: 3, b: 0, h: 11 });
        expect(kuerze("äöü".repeat(5), 4)).toBe("äöüä…");
    });
    it("finds the element under the layer, skipping the feedback UI", () => {
        baue(`<div ${FEEDBACK_UI}><span id="ebene"></span></div><p id="ziel">x</p>`);
        const fake = {
            documentElement: document.documentElement,
            body: document.body,
            elementsFromPoint: () => [document.getElementById("ebene"), document.getElementById("ziel"), document.body],
        };
        expect(elementUnter(5, 5, fake)?.id).toBe("ziel");
    });
});
describe("limit", () => {
    it("takes no more than 30 marks, like the core", () => {
        let l = [];
        for (let i = 0; i < 35; i++)
            l = fuegeHinzu(l, { rahmen: { x: i, y: 0, b: 1, h: 1 } });
        expect(l).toHaveLength(MARKIERUNGEN_MAX);
        expect(l[29].nr).toBe(30);
    });
});
