// @vitest-environment happy-dom
// The template `whiteboard` (docs/nachbau/whiteboard-lektion.md, points 3-12): built once, steps
// show their elements at a fixed place, plays by itself and stops at `halt`, keys at any time.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const quelle = (pfad) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const ordner = "../../../docs/beispiel/vault/vorlagen/whiteboard/";
const vorlageHtml = quelle(ordner + "vorlage.html");
const beispiel = JSON.parse(quelle(ordner + "schema.json")).examples[0];
const w = window;
let aufrufe = [];
// Listeners of earlier tests stay on window; each test only drives the newest page.
let aufraeumen = [];
beforeEach(() => {
    vi.useFakeTimers();
    aufrufe = [];
    Object.defineProperty(Element.prototype, "animate", {
        configurable: true,
        value(frames, opts) {
            const anim = {
                playState: "running",
                pause() { this.playState = "paused"; },
                play() { this.playState = "running"; },
                finish() { this.playState = "finished"; },
            };
            aufrufe.push({ el: this, frames, opts, anim });
            return anim;
        },
    });
});
afterEach(() => {
    aufraeumen.forEach((f) => f());
    aufraeumen = [];
    document.body.innerHTML = "";
    delete w.__TAFEL_DATEN__;
    delete Element.prototype.animate;
    vi.useRealTimers();
    vi.restoreAllMocks();
});
function lade(daten) {
    w.__TAFEL_DATEN__ = daten;
    const m = vorlageHtml.match(/<body>([\s\S]*?)<script>([\s\S]*?)<\/script>[\s\S]*?<\/body>/);
    if (!m)
        throw new Error("Markup und Skript in vorlage.html nicht gefunden");
    document.body.innerHTML = m[1];
    // Keep only this page's listeners: record and remove them after the test.
    const add = window.addEventListener.bind(window);
    const spy = vi.spyOn(window, "addEventListener").mockImplementation((typ, f, o) => {
        add(typ, f, o);
        aufraeumen.push(() => window.removeEventListener(typ, f, o));
    });
    new Function(m[2])();
    spy.mockRestore();
}
const $ = (id) => document.getElementById(id);
// Per step: is any of its parts (drawing in the svg, text over it) visible?
const sichtbar = () => Array.from(document.querySelectorAll("svg [data-schritt]")).map((_, i) => Array.from(document.querySelectorAll(`[data-schritt="${i}"] > *`)).some((c) => c.style.visibility === "visible"));
const taste = (key, ziel = document.body) => {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    ziel.dispatchEvent(e);
    return e;
};
const stand = () => $("wb-stand").textContent;
const fuenf = {
    titel: "Fünf",
    schritte: [
        { satz: "eins", titel: "A", kaesten: [{ x: 6, y: 26, b: 44, h: 42, titel: "K", farbe: "gruen" }] },
        { satz: "zwei", formeln: [{ formel: "$x$", x: 20, y: 30 }] },
        { satz: "drei", halt: true, pfeile: [{ von: [1, 1], nach: [20, 20], text: "p" }] },
        { satz: "vier", leeren: true, skizzen: [{ form: "kreis", x: 1, y: 1, b: 10, h: 10 }] },
        { satz: "fünf", texte: [{ text: "t", x: 1, y: 1 }] },
    ],
};
describe("whiteboard vorlage.html", () => {
    it("baut alle Elemente beim Laden auf, zeigt aber nur den Titel (Punkt 3, 4)", () => {
        lade(beispiel);
        expect(document.querySelectorAll("svg [data-schritt]")).toHaveLength(beispiel.schritte.length);
        expect(sichtbar().every((s) => !s)).toBe(true);
        expect($("wb-ebene").textContent).toContain("Drei Arten der Polarisation");
        expect($("wb-svg").getAttribute("viewBox")).toBe("0 0 1600 900");
        expect($("wb-satz").textContent).toBe("");
        expect(stand()).toBe("Schritt 0 von 6");
        expect(document.activeElement).toBe($("wb")); // the keys work at once (point 8)
    });
    it("blendet nur ein: die Lage jedes Elements bleibt vor und nach dem Einblenden gleich (Punkt 4)", () => {
        lade(beispiel);
        const lage = () => Array.from(document.querySelectorAll("[data-schritt] *")).map((e) => ["x", "y", "width", "height", "d", "cx", "cy", "r", "transform", "x1", "y2"]
            .map((a) => e.getAttribute(a))
            .concat([e.style.left, e.style.top, e.style.width])
            .join(","));
        const vorher = lage();
        taste("End");
        taste("Home");
        taste("ArrowRight");
        expect(lage()).toEqual(vorher);
    });
    it("zeichnet einen Schritt in fester Reihenfolge in höchstens 0,6 s (Punkt 4)", () => {
        lade(fuenf);
        taste("ArrowRight");
        const kasten = aufrufe.map((a) => a.el.tagName.toLowerCase());
        expect(kasten).toEqual(["div", "rect"]); // title first, then the frame
        expect(aufrufe[1].frames[0]).toMatchObject({ strokeDashoffset: 1 });
        taste("ArrowRight");
        taste("ArrowRight");
        const pfeil = aufrufe.slice(3).map((a) => a.el.tagName.toLowerCase());
        expect(pfeil).toEqual(["line", "path", "div"]); // line, then head, then text
        for (const a of aufrufe) {
            expect(Number(a.opts.delay) + Number(a.opts.duration)).toBeLessThanOrEqual(600);
        }
    });
    it("zeigt den Satz des Schritts im aria-live-Feld (Punkt 5)", () => {
        lade(fuenf);
        expect($("wb-satz").getAttribute("aria-live")).toBe("polite");
        taste("ArrowRight");
        expect($("wb-satz").textContent).toBe("eins");
        taste("ArrowRight");
        expect($("wb-satz").textContent).toBe("zwei");
    });
    it("hat die Bedienleiste mit Kürzeln, Stand mit Titel und Marken (Punkt 6)", () => {
        lade(fuenf);
        const knoepfe = Array.from(document.querySelectorAll(".wb-gruppe button")).map((b) => b.textContent);
        expect(knoepfe).toEqual(["Zurück←", "AbspielenLeertaste", "Weiter→", "Noch einmalR", "Alles zeigenEnde"]);
        taste("ArrowRight");
        expect(stand()).toBe("Schritt 1 von 5: A");
        const marken = document.querySelectorAll(".wb-marke");
        expect(marken).toHaveLength(5);
        expect(marken[0].getAttribute("aria-current")).toBe("step");
        marken[2].click();
        expect(stand()).toBe("Schritt 3 von 5");
        expect(marken[2].getAttribute("aria-current")).toBe("step");
    });
    it("spielt mit der Lesedauer weiter, hält nach halt und am Ende (Punkt 7)", () => {
        lade(fuenf);
        vi.advanceTimersByTime(20000);
        expect(stand()).toBe("Schritt 0 von 5"); // nothing starts by itself
        $("wb-spiel").click();
        expect(stand()).toBe("Schritt 1 von 5: A");
        expect($("wb-spiel-wort").textContent).toBe("Pause");
        vi.advanceTimersByTime(3999); // "eins": 2 s + 4 × 60 ms, but at least 4 s
        expect(stand()).toBe("Schritt 1 von 5: A");
        vi.advanceTimersByTime(1);
        expect(stand()).toBe("Schritt 2 von 5");
        vi.advanceTimersByTime(4000);
        expect(stand()).toBe("Schritt 3 von 5"); // halt
        vi.advanceTimersByTime(20000);
        expect(stand()).toBe("Schritt 3 von 5");
        expect($("wb-spiel-wort").textContent).toBe("Abspielen");
        taste(" ");
        expect(stand()).toBe("Schritt 4 von 5");
        vi.advanceTimersByTime(4000);
        expect(stand()).toBe("Schritt 5 von 5");
        vi.advanceTimersByTime(20000);
        expect($("wb-spiel-wort").textContent).toBe("Abspielen");
    });
    it("begrenzt die Lesedauer auf 15 s und rechnet 60 ms je Zeichen", () => {
        lade({ titel: "T", schritte: [{ satz: "x".repeat(100) }, { satz: "x".repeat(300) }, { satz: "e" }] });
        taste(" ");
        vi.advanceTimersByTime(7999); // 2 s + 100 × 60 ms
        expect(stand()).toBe("Schritt 1 von 3");
        vi.advanceTimersByTime(1);
        expect(stand()).toBe("Schritt 2 von 3");
        vi.advanceTimersByTime(14999); // 2 s + 18 s, capped at 15 s
        expect(stand()).toBe("Schritt 2 von 3");
        vi.advanceTimersByTime(1);
        expect(stand()).toBe("Schritt 3 von 3");
    });
    it("wirkt mit allen Tasten jederzeit und ruft preventDefault (Punkt 8)", () => {
        lade(fuenf);
        expect(taste("ArrowRight").defaultPrevented).toBe(true);
        expect(stand()).toBe("Schritt 1 von 5: A");
        expect(taste("End").defaultPrevented).toBe(true);
        expect(stand()).toBe("Schritt 5 von 5");
        expect(taste("ArrowLeft").defaultPrevented).toBe(true);
        expect(stand()).toBe("Schritt 4 von 5");
        const vorher = aufrufe.length;
        expect(taste("r").defaultPrevented).toBe(true);
        expect(aufrufe.length).toBeGreaterThan(vorher);
        expect(taste("Home").defaultPrevented).toBe(true);
        expect(stand()).toBe("Schritt 0 von 5");
        expect(taste(" ").defaultPrevented).toBe(true);
        expect($("wb-spiel-wort").textContent).toBe("Pause");
        // Mid-play and mid-drawing the arrow still goes on at once.
        expect(taste("ArrowRight").defaultPrevented).toBe(true);
        expect(stand()).toBe("Schritt 2 von 5");
        // On a focused button the space bar is that button's.
        expect(taste(" ", $("wb-weiter")).defaultPrevented).toBe(false);
        expect(taste("x").defaultPrevented).toBe(false);
    });
    it("springt sofort in den Zustand nach dem Zielschritt und beachtet leeren (Punkt 9)", () => {
        lade(fuenf);
        taste("End");
        expect(sichtbar()).toEqual([false, false, false, true, true]); // step 4 cleared the board
        aufrufe = [];
        document.querySelectorAll(".wb-marke")[1].click();
        expect(sichtbar()).toEqual([true, true, false, false, false]);
        // Only the target step draws.
        expect(aufrufe.every((a) => a.el.closest("[data-schritt]").getAttribute("data-schritt") === "1")).toBe(true);
        expect(aufrufe.length).toBeGreaterThan(0);
    });
    it("hält beim Pausieren das Zeichnen an und setzt es fort; Weiter beendet es (Punkt 10)", () => {
        lade(fuenf);
        taste(" ");
        const erste = aufrufe.map((a) => a.anim);
        taste(" ");
        expect(erste.every((a) => a.playState === "paused")).toBe(true);
        vi.advanceTimersByTime(20000);
        expect(stand()).toBe("Schritt 1 von 5: A");
        taste(" ");
        expect(erste.every((a) => a.playState === "running")).toBe(true);
        taste("ArrowRight");
        expect(erste.every((a) => a.playState === "finished")).toBe(true);
        expect(stand()).toBe("Schritt 2 von 5");
    });
    it("zeichnet mit Bewegung aus nichts, zeigt aber alles und spielt weiter (Punkt 11)", () => {
        lade(fuenf);
        window.dispatchEvent(new MessageEvent("message", { source: window.parent, data: { protokoll: 1, typ: "init", bewegung: "aus" } }));
        taste(" ");
        expect(aufrufe).toHaveLength(0);
        expect(sichtbar()[0]).toBe(true);
        vi.advanceTimersByTime(4000);
        expect(stand()).toBe("Schritt 2 von 5");
    });
    it("zeichnet bei prefers-reduced-motion nichts (Punkt 11)", () => {
        vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true });
        lade(fuenf);
        taste("ArrowRight");
        expect(aufrufe).toHaveLength(0);
    });
    it("färbt mit festen Werten und behält beim wiederholten init den Schritt (Punkt 12, 14)", () => {
        lade(fuenf);
        taste("ArrowRight");
        taste("ArrowRight");
        const rect = document.querySelector("[data-schritt] rect");
        expect(rect.style.color).not.toContain("var(");
        expect(rect.getAttribute("stroke")).toBe("currentColor");
        window.dispatchEvent(new MessageEvent("message", { source: window.parent, data: { protokoll: 1, typ: "init", farbschema: "hell" } }));
        expect(stand()).toBe("Schritt 2 von 5");
        expect(sichtbar()).toEqual([true, true, false, false, false]);
    });
    it("schickt dem Tutor die Tafel im aktuellen Stand, Text als foreignObject (Punkt 14)", () => {
        const gesendet = [];
        vi.spyOn(window.parent, "postMessage").mockImplementation((m) => void gesendet.push(m));
        let gezeichnet = null;
        w.Kit = {
            png: (el, _b, _h, _g, fertig) => {
                gezeichnet = el;
                fertig("data:image/png;base64,x");
            },
        };
        lade(fuenf);
        taste("ArrowRight");
        window.dispatchEvent(new MessageEvent("message", { source: window.parent, data: { protokoll: 1, typ: "bild", nr: 3 } }));
        delete w.Kit;
        expect(gesendet).toEqual([{ protokoll: 1, typ: "bild", nr: 3, png: "data:image/png;base64,x" }]);
        // Title and the box title of step 1; the formula of step 2 is not shown yet.
        const texte = Array.from(gezeichnet.querySelectorAll("foreignObject")).map((f) => f.textContent);
        expect(texte).toEqual(["Fünf", "K"]);
        expect(gezeichnet.querySelector("foreignObject").getAttribute("y")).toBe("20");
        expect(document.querySelector(".kit")).not.toBeNull(); // the frame leaves `bild` to the page
    });
    it("setzt freies SVG in sein Rechteck", () => {
        lade(beispiel);
        const innen = document.querySelector("[data-schritt='0'] svg");
        expect([innen.getAttribute("x"), innen.getAttribute("width")]).toEqual(["1180", "340"]);
        expect(innen.querySelector("path")).not.toBeNull();
    });
});
