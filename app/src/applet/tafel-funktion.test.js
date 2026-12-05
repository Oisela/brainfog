// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
const quelle = (pfad) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const vorlageHtml = quelle("../../../docs/beispiel/vault/vorlagen/funktion/vorlage.html");
const w = window;
afterEach(() => {
    document.body.innerHTML = "";
    delete w.__TAFEL_DATEN__;
    delete w.__tafelParseExpr;
    delete w.renderMathInElement;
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
describe("funktion vorlage.html", () => {
    it("zeichnet sin(x) mit variierender Kurve statt einer flachen Nulllinie", () => {
        ladeVorlage({
            titel: "Sinustest",
            x_min: -3.14,
            x_max: 3.14,
            funktionen: [{ ausdruck: "sin(x)", bezeichnung: "f(x)" }],
        });
        const kurvenG = document.getElementById("tf-kurven");
        const path = kurvenG.querySelector("path");
        expect(path).not.toBeNull();
        const d = path.getAttribute("d");
        expect(d).toContain("M ");
        expect(d).toContain("L ");
        // Gegenprobe: Bei flacher Linie wären alle Y-Werte im Pfad identisch.
        const yWerte = d.match(/L [\d.-]+ ([\d.-]+)/g)?.map((s) => s.split(" ")[2]);
        const min = Math.min(...(yWerte?.map(Number) || []));
        const max = Math.max(...(yWerte?.map(Number) || []));
        expect(max - min).toBeGreaterThan(10);
    });
    it("meldet Fehler auf der Tafel bei unbekannter Funktion und setzt Fehlerbox bei Erfolg zurück", () => {
        ladeVorlage({
            funktionen: [{ ausdruck: "sinh(x)", bezeichnung: "Kurve mit sinh" }],
        });
        const fehlerElem = document.getElementById("tf-fehler");
        expect(fehlerElem.style.display).toBe("block");
        expect(fehlerElem.textContent).toContain("Unbekannte Funktion „sinh“");
        // Kann 7: Gegenprobe: Gültige Funktion setzt die Fehlerbox zurück
        ladeVorlage({
            funktionen: [{ ausdruck: "sin(x)", bezeichnung: "Gültig" }],
        });
        const fehlerElemGut = document.getElementById("tf-fehler");
        expect(fehlerElemGut.style.display).toBe("none");
        expect(fehlerElemGut.textContent).toBe("");
    });
    it("rendert formel mit KaTeX via renderMathInElement (Soll 3)", () => {
        let aufgerufenMit = null;
        let optionen = null;
        w.renderMathInElement = (el, opts) => {
            aufgerufenMit = el;
            optionen = opts;
            el.innerHTML = `<span class="katex-mock">${el.textContent}</span>`;
        };
        ladeVorlage({
            formel: "$f(x) = a \\sin(b x)$",
            funktionen: [{ ausdruck: "sin(x)" }],
        });
        const formelElem = document.getElementById("tf-formel");
        expect(aufgerufenMit).toBe(formelElem);
        expect(formelElem.innerHTML).toContain("katex-mock");
        expect(formelElem.style.display).not.toBe("none");
        expect(optionen).toHaveProperty("throwOnError", false);
        // Gegenprobe: Ohne formel wird das Element ausgeblendet
        ladeVorlage({
            funktionen: [{ ausdruck: "sin(x)" }],
        });
        const formelOhne = document.getElementById("tf-formel");
        expect(formelOhne.style.display).toBe("none");
    });
    it("meldet Fehler bei Regler namens x und prüft scope vor Konstanten (Soll 2)", () => {
        // Regler x ist nicht erlaubt
        ladeVorlage({
            regler: [{ name: "x", min: 0, max: 10, wert: 2 }],
            funktionen: [{ ausdruck: "x" }],
        });
        const fehlerElem = document.getElementById("tf-fehler");
        expect(fehlerElem.style.display).toBe("block");
        expect(fehlerElem.textContent).toContain("Regler darf nicht „x“ heißen");
        expect(document.querySelectorAll(".tf-regler-zeile").length).toBe(0);
        // Regler pi oder e wird zuerst im scope ausgewertet, nicht still durch Konstanten verdeckt
        ladeVorlage({
            funktionen: [{ ausdruck: "pi" }],
        });
        const parse = w.__tafelParseExpr;
        expect(parse).toBeTypeOf("function");
        // Ohne Parameter im Scope: mathematische Konstante
        expect(parse("pi")({})).toBeCloseTo(Math.PI);
        expect(parse("e")({})).toBeCloseTo(Math.E);
        // Mit Parameter im Scope: Parameter überschreibt Konstante
        expect(parse("pi")({ pi: 42 })).toBe(42);
        expect(parse("e")({ e: 2.7 })).toBe(2.7);
    });
    it("prüft mathematische Ausdrücke über den echten Vorlagenparser (Muss 1)", () => {
        ladeVorlage({
            funktionen: [{ ausdruck: "sin(x)" }],
        });
        const parse = w.__tafelParseExpr;
        expect(parse).toBeTypeOf("function");
        // sin(x) und sin(pi/2)
        const fnSin = parse("sin(x)");
        expect(fnSin({ x: 0 })).toBeCloseTo(0);
        expect(fnSin({ x: Math.PI / 2 })).toBeCloseTo(1);
        // -x^2 vs (-x)^2 (unäres Minus schwächer als ^)
        const fnNegX2 = parse("-x^2");
        expect(fnNegX2({ x: 3 })).toBe(-9);
        expect(fnNegX2({ x: -3 })).toBe(-9);
        // Gegenprobe mit expliziter Klammerung
        const fnKlammer = parse("(-x)^2");
        expect(fnKlammer({ x: 3 })).toBe(9);
        // 2x, 2(x+1)
        expect(parse("2x")({ x: 4 })).toBe(8);
        expect(parse("2(x+1)")({ x: 4 })).toBe(10);
        // exp(-x^2)
        const fnExp = parse("exp(-x^2)");
        expect(fnExp({ x: 0 })).toBeCloseTo(1);
        expect(fnExp({ x: 2 })).toBeCloseTo(Math.exp(-4));
        // Exponentialschreibweise 1e-3
        expect(parse("1e-3")({})).toBeCloseTo(0.001);
        expect(parse("2.5e2 * x")({ x: 2 })).toBe(500);
        // Rechtsassoziativität bei Potenzen: 2^3^2 = 2^(3^2) = 2^9 = 512
        expect(parse("2^3^2")({})).toBe(512);
        // Unbekannte Funktionen / Variablen werfen verständliche Fehler
        expect(() => parse("sinh(x)")).toThrow(/Unbekannte Funktion „sinh“/);
        expect(() => parse("unbekannt(x)")).toThrow(/Unbekannte Funktion „unbekannt“/);
        expect(() => parse("x + unbekannt")({ x: 1 })).toThrow(/Unbekannte Variable „unbekannt“/);
    });
});
