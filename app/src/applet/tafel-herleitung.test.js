// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
const quelle = (pfad) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const vorlageHtml = quelle("../../../docs/beispiel/vault/vorlagen/herleitung/vorlage.html");
const w = window;
afterEach(() => {
    document.body.innerHTML = "";
    delete w.__TAFEL_DATEN__;
    delete w.renderMathInElement;
    vi.restoreAllMocks();
});
function ladeVorlage(daten) {
    w.__TAFEL_DATEN__ = daten;
    // Extract body markup and script from vorlageHtml
    const bodyMatch = vorlageHtml.match(/<body>([\s\S]*?)<script>([\s\S]*?)<\/script>[\s\S]*?<\/body>/);
    if (!bodyMatch)
        throw new Error("Markup und Skript in vorlage.html nicht gefunden");
    const [, markup, script] = bodyMatch;
    document.body.innerHTML = markup;
    new Function(script)();
}
describe("herleitung vorlage.html", () => {
    const beispielDaten = {
        titel: "Herleitung Test",
        schritte: [
            { formel: "x_1", erklaerung: "Erster Schritt" },
            { formel: "x_2", erklaerung: "Zweiter Schritt", hinweis: "Denke an Kettenregel" },
            { formel: "x_3", erklaerung: "Dritter Schritt" },
        ],
    };
    it("zeigt den Tipp des nächsten verdeckten Schritts vor dem Aufdecken über den Knöpfen", () => {
        ladeVorlage(beispielDaten);
        const tippBox = document.getElementById("hl-naechster-tipp");
        const tippBtn = document.getElementById("hl-tipp-naechster-btn");
        const tippText = document.getElementById("hl-tipp-naechster-text");
        const btnWeiter = document.getElementById("hl-weiter");
        // Vor dem Aufdecken von Schritt 2: Tipp für Schritt 2 ist sichtbar vorhanden
        expect(tippBox.style.display).toBe("block");
        expect(tippText.textContent).toBe("Denke an Kettenregel");
        expect(tippText.style.display).toBe("none");
        // Klick auf Tipp-Knopf öffnet den Hinweis
        tippBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        expect(tippText.style.display).toBe("block");
        // Schritt 2 aufdecken
        btnWeiter.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        // Schritt 3 hat keinen Hinweis -> Tipp-Bereich wird ausgeblendet
        expect(tippBox.style.display).toBe("none");
    });
    it("fängt Leertaste und Enter auf einem fokussierten Knopf nicht ab (cancelable: true)", () => {
        ladeVorlage(beispielDaten);
        const btnAlle = document.getElementById("hl-alle");
        btnAlle.focus();
        // Tastendruck auf fokussiertem Knopf: darf vom globalen Listener nicht abgefangen werden
        const tasteAufKnopf = new KeyboardEvent("keydown", {
            key: " ",
            code: "Space",
            bubbles: true,
            cancelable: true,
        });
        btnAlle.dispatchEvent(tasteAufKnopf);
        // defaultPrevented muss false sein, da der Knopf selbst das Ereignis behandeln soll
        expect(tasteAufKnopf.defaultPrevented).toBe(false);
        // Gegenprobe: Auf neutralem Element fängt der globale Listener die Leertaste ab
        const tasteGlobal = new KeyboardEvent("keydown", {
            key: " ",
            code: "Space",
            bubbles: true,
            cancelable: true,
        });
        document.body.dispatchEvent(tasteGlobal);
        expect(tasteGlobal.defaultPrevented).toBe(true);
    });
    it("navigiert mit Leertaste vor und mit Shift+Leertaste zurück (cancelable: true)", () => {
        ladeVorlage(beispielDaten);
        const statusElem = document.getElementById("hl-status");
        expect(statusElem.textContent).toContain("1 von 3");
        // Leertaste deckt nächsten Schritt auf
        const spaceDown = new KeyboardEvent("keydown", {
            key: " ",
            code: "Space",
            bubbles: true,
            cancelable: true,
        });
        document.body.dispatchEvent(spaceDown);
        expect(spaceDown.defaultPrevented).toBe(true);
        expect(statusElem.textContent).toContain("2 von 3");
        // Shift+Leertaste geht einen Schritt zurück (Kann 8)
        const shiftSpaceDown = new KeyboardEvent("keydown", {
            key: " ",
            code: "Space",
            shiftKey: true,
            bubbles: true,
            cancelable: true,
        });
        document.body.dispatchEvent(shiftSpaceDown);
        expect(shiftSpaceDown.defaultPrevented).toBe(true);
        expect(statusElem.textContent).toContain("1 von 3");
    });
    describe("Übergang zwischen zwei Schritten", () => {
        // Stand-in for KaTeX: "[name:text]" becomes a marked part, the rest plain text.
        function mockKatex() {
            // Like auto-render it keeps the surrounding elements and only rewrites the formula.
            w.renderMathInElement = (el) => {
                el.querySelectorAll(".hl-formel").forEach((f) => {
                    // Innermost first, so marks may be nested like \htmlClass in \htmlClass.
                    const innen = /\[([a-z0-9-]+):([^[\]]*)\]/g;
                    let html = f.textContent ?? "";
                    while (innen.test(html)) {
                        html = html.replace(innen, '<span class="enclosing t-$1">$2</span>');
                    }
                    f.innerHTML = html;
                });
            };
        }
        function spioniereAnimate() {
            const aufrufe = [];
            Object.defineProperty(Element.prototype, "animate", {
                configurable: true,
                value(frames) {
                    aufrufe.push({ el: this, frames });
                    return { finish() { } };
                },
            });
            return aufrufe;
        }
        afterEach(() => {
            delete Element.prototype.animate;
        });
        const bewegt = (a) => a.filter((x) => "transform" in x.frames[0]);
        const eingeblendet = (a) => a.filter((x) => x.frames[0].opacity === 0);
        const ausgeblendet = (a) => a.filter((x) => x.frames[0].opacity === 1);
        const markiert = {
            schritte: [
                { formel: "[w:w(z)]^2 = [b:1+z]" },
                { formel: "[w:w(z)] = √[b:1+z]" },
                { formel: "x" },
            ],
        };
        it("lässt markierte Teile wandern und blendet den Rest aus bzw. ein", () => {
            mockKatex();
            const aufrufe = spioniereAnimate();
            ladeVorlage(markiert);
            document.getElementById("hl-weiter").click();
            const geist = document.querySelector(".hl-geist");
            expect(geist).not.toBeNull();
            expect(bewegt(aufrufe).map((a) => a.el.className)).toEqual(["enclosing t-w", "enclosing t-b"]);
            // The ghost's paired parts are hidden, its unpaired text fades out.
            expect(geist.querySelectorAll(".t-w, .t-b")[0].style.opacity).toBe("0");
            expect(ausgeblendet(aufrufe).every((a) => geist.contains(a.el))).toBe(true);
            expect(ausgeblendet(aufrufe).map((a) => a.el.textContent).join("")).toContain("^2 =");
            // In the new formula only the unpaired text fades in.
            expect(eingeblendet(aufrufe).map((a) => a.el.textContent).join("")).toBe(" = √");
        });
        it("bewegt bei verschachtelten Marken nur das äußere Teil, das innere geht mit", () => {
            mockKatex();
            const aufrufe = spioniereAnimate();
            ladeVorlage({
                schritte: [{ formel: "[r:√[b:1+z]] = y" }, { formel: "x = [r:√[b:1+z]]" }],
            });
            document.getElementById("hl-weiter").click();
            expect(bewegt(aufrufe).map((a) => a.el.className)).toEqual(["enclosing t-r"]);
            expect(bewegt(aufrufe)[0].el.querySelector(".t-b")).not.toBeNull();
        });
        it("blendet ohne Marken nur über", () => {
            mockKatex();
            const aufrufe = spioniereAnimate();
            ladeVorlage(beispielDaten);
            document.getElementById("hl-weiter").click();
            expect(bewegt(aufrufe)).toHaveLength(0);
            expect(eingeblendet(aufrufe)).toHaveLength(1);
            expect(ausgeblendet(aufrufe)).toHaveLength(1);
        });
        it("bewegt bei prefers-reduced-motion nichts", () => {
            mockKatex();
            vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true });
            const aufrufe = spioniereAnimate();
            ladeVorlage(markiert);
            document.getElementById("hl-weiter").click();
            expect(bewegt(aufrufe)).toHaveLength(0);
            expect(eingeblendet(aufrufe).length).toBeGreaterThan(0);
        });
        it("spielt mit „Noch einmal“ den Übergang erneut und räumt beim Zurückgehen auf", () => {
            mockKatex();
            const aufrufe = spioniereAnimate();
            ladeVorlage(markiert);
            const nochmal = document.getElementById("hl-nochmal");
            const zurueck = document.getElementById("hl-zurueck");
            expect(nochmal.disabled).toBe(true);
            expect(zurueck.disabled).toBe(true);
            document.getElementById("hl-weiter").click();
            const erst = bewegt(aufrufe).length;
            nochmal.click();
            expect(bewegt(aufrufe).length).toBe(2 * erst);
            expect(document.querySelectorAll(".hl-geist")).toHaveLength(1);
            zurueck.click();
            expect(document.querySelectorAll(".hl-geist")).toHaveLength(0);
            expect(document.getElementById("hl-status").textContent).toContain("1 von 3");
        });
    });
    it("traut KaTeX nur \\htmlClass mit Marken nach der Spezifikation (t-, a-z, 0-9, -)", () => {
        let trust;
        w.renderMathInElement = (_el, opts) => {
            trust = opts.trust;
        };
        ladeVorlage(beispielDaten);
        const erlaubt = (command, klasse) => trust({ command, class: klasse });
        expect(erlaubt("\\htmlClass", "t-b")).toBe(true);
        expect(erlaubt("\\htmlClass", "t-zaehler-2")).toBe(true);
        for (const klasse of ["t-W", "t-a_b", "t-", "b", "t-a b", "x t-a", undefined]) {
            expect(erlaubt("\\htmlClass", klasse)).toBe(false);
        }
        expect(erlaubt("\\href", "t-b")).toBe(false);
        expect(erlaubt("\\htmlStyle", "t-b")).toBe(false);
    });
    it("geht mit Pfeil rechts vor und mit Pfeil links zurück", () => {
        ladeVorlage(beispielDaten);
        const status = document.getElementById("hl-status");
        const taste = (key) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        taste("ArrowRight");
        expect(status.textContent).toContain("2 von 3");
        taste("ArrowLeft");
        expect(status.textContent).toContain("1 von 3");
    });
});
