// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
const quelle = (pfad) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const vorlageHtml = quelle("../../../docs/beispiel/vault/vorlagen/zeiger/vorlage.html");
const w = window;
afterEach(() => {
    document.body.innerHTML = "";
    delete w.__TAFEL_DATEN__;
});
function ladeVorlage(daten) {
    w.__TAFEL_DATEN__ = daten;
    const bodyMatch = vorlageHtml.match(/<body>([\s\S]*?)<script>([\s\S]*?)<\/script>[\s\S]*?<\/body>/);
    if (!bodyMatch)
        throw new Error("Markup und Skript in vorlage.html nicht gefunden");
    const [, markup, script] = bodyMatch;
    document.body.innerHTML = markup;
    new Function(script)();
}
describe("zeiger vorlage.html", () => {
    it("schneidet den Summenvektor bei summe: true nicht ab (bezieht Summe in Skala ein)", () => {
        // Zwei Zeiger mit Betrag 5 in dieselbe Richtung (0°).
        // Jeder Zeiger hat Betrag 5, ihre Summe hat Betrag 10.
        ladeVorlage({
            modus: "polar",
            summe: true,
            zeiger: [
                { name: "A", betrag: 5, winkel_grad: 0 },
                { name: "B", betrag: 5, winkel_grad: 0 },
            ],
        });
        const vektorenG = document.getElementById("tz-vektoren");
        const lines = vektorenG.querySelectorAll("line");
        // Find sum vector line (marker-end url(#tz-m-sum))
        const sumLine = Array.from(lines).find((l) => l.getAttribute("marker-end") === "url(#tz-m-sum)");
        expect(sumLine).not.toBeUndefined();
        // Die Endkoordinate der Summe muss innerhalb des viewBox (0..500) liegen
        const x2 = parseFloat(sumLine.getAttribute("x2"));
        expect(x2).toBeGreaterThan(250);
        expect(x2).toBeLessThanOrEqual(450); // rPlot ist 190, Ursprung bei 250 -> max x um 440
        // Gegenprobe: Summenvektor trägt die Akzentfarbe var(--accent, #2563eb)
        expect(sumLine.getAttribute("stroke")).toBe("var(--accent, #2563eb)");
    });
    it("rendert Zeigernamen sicher ohne innerHTML-Interpolation und in Barrierefreier Schriftfarbe", () => {
        ladeVorlage({
            summe: true,
            zeiger: [
                { name: "E_1 & <special>", betrag: 2, winkel_grad: 45 },
                { name: "E_2", betrag: 2, winkel_grad: 90 },
            ],
        });
        const beschriftungG = document.getElementById("tz-beschriftung");
        const textNode = Array.from(beschriftungG.querySelectorAll("text")).find((t) => t.textContent === "E_1 & <special>");
        expect(textNode).not.toBeUndefined();
        // Soll 5: Beschriftung in --ink für barrierefreien Kontrast (D17)
        expect(textNode.getAttribute("fill")).toBe("var(--ink, #111)");
        // Kann 9: Zeiger 1 Farbe unterscheidet sich von der Summenfarbe (var(--accent...))
        const zeigerLinie1 = document.getElementById("tz-vektoren").querySelector("line");
        expect(zeigerLinie1).not.toBeNull();
        expect(zeigerLinie1.getAttribute("stroke")).toBe("var(--x2, #2e6b61)");
    });
});
