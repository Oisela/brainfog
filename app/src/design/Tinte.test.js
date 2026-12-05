import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Balken, Haken, Kreis, Skizze, SKIZZEN } from "./Tinte";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const lies = (datei) => readFileSync(new URL(datei, import.meta.url), "utf8");
describe("ink building blocks (0.8.20, A1)", () => {
    let box;
    let root;
    beforeEach(() => {
        box = document.createElement("div");
        document.body.append(box);
        root = createRoot(box);
    });
    afterEach(() => {
        act(() => root.unmount());
        box.remove();
    });
    const zeige = (el) => act(async () => root.render(el));
    it("draws a tick and a circle as decoration: the word beside them carries the meaning", async () => {
        await zeige(_jsxs(_Fragment, { children: [_jsx(Haken, {}), _jsx(Haken, { zieht: true }), _jsx(Kreis, {}), _jsx(Kreis, { art: "laeuft" }), _jsx(Kreis, { art: "voll" })] }));
        const bilder = [...box.querySelectorAll("svg")];
        expect(bilder).toHaveLength(5);
        for (const b of bilder)
            expect(b.getAttribute("aria-hidden")).toBe("true");
        expect(bilder.map((b) => b.getAttribute("class"))).toEqual([
            "tinte haken",
            "tinte haken zieht",
            "tinte kreis kreis-leer",
            "tinte kreis kreis-laeuft",
            "tinte kreis kreis-voll",
        ]);
        // Every stroke that draws itself has a normalised length, so one rule animates them all.
        for (const p of box.querySelectorAll(".zieht path"))
            expect(p.getAttribute("pathLength")).toBe("1");
    });
    it("has the six sketches, each drawing itself stroke by stroke with one green stroke", async () => {
        expect([...SKIZZEN].sort()).toEqual(["fahne", "gipfel", "heft", "mond", "sonne", "woche"]);
        for (const name of SKIZZEN) {
            await zeige(_jsx(Skizze, { name: name }));
            const bild = box.querySelector("svg.skizze");
            expect(bild.getAttribute("aria-hidden")).toBe("true");
            const striche = [...bild.querySelectorAll("path")];
            expect(striche.length, name).toBeGreaterThanOrEqual(2);
            expect(striche.filter((p) => p.getAttribute("class") === "gruen"), name).toHaveLength(1);
            for (const p of striche)
                expect(p.getAttribute("pathLength")).toBe("1");
        }
    });
    it("shows progress as a scribbled bar with its numbers for a screen reader", async () => {
        await zeige(_jsx(Balken, { anteil: 0.6, farbe: "var(--x1)", name: "T3 diese Woche" }));
        const balken = box.querySelector(".kritzel");
        expect(balken.getAttribute("role")).toBe("progressbar");
        expect(balken.getAttribute("aria-label")).toBe("T3 diese Woche");
        expect(balken.getAttribute("aria-valuenow")).toBe("60");
        expect(balken.style.getPropertyValue("--kritzel-farbe")).toBe("var(--x1)");
        expect(balken.querySelector("i").style.width).toBe("60%");
    });
    it("keeps the bar inside its frame for values outside 0 to 1", async () => {
        await zeige(_jsx(Balken, { anteil: 1.7, name: "voll" }));
        expect(box.querySelector(".kritzel i").getAttribute("style")).toContain("width: 100%");
        expect(box.querySelector(".kritzel").getAttribute("aria-valuenow")).toBe("100");
        await zeige(_jsx(Balken, { anteil: Number.NaN, name: "leer" }));
        expect(box.querySelector(".kritzel i").getAttribute("style")).toContain("width: 0%");
    });
    it("styles line, frame and margin stroke from tokens only, and every ink token exists", () => {
        const css = lies("./notizbuch.css");
        const tokens = lies("./tokens.css");
        for (const klasse of [".tinte-linie", ".tinte-unter", ".tinte-rand", ".rahmen", ".rahmen-akzent", ".rahmen-frist", ".kritzel", ".titelwort", ".randnotiz", ".wird-scharf", ".logo", ".startbild"]) {
            expect(css, klasse).toMatch(new RegExp(`\\${klasse}[\\s,:.{>]`));
        }
        const gebraucht = new Set([...css.matchAll(/var\((--(?:tinte|papier|licht|start|logo)-[\w-]+)/g)].map((m) => m[1]));
        expect(gebraucht.size).toBeGreaterThan(5);
        for (const t of gebraucht)
            expect(tokens, t).toMatch(new RegExp(`${t}:`));
    });
    it("stays visible when nothing may move: a stroke hides only inside its own keyframes", () => {
        const css = lies("./notizbuch.css").replace(/\/\*[\s\S]*?\*\//g, "");
        const ausserhalb = css.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
        expect(ausserhalb).not.toMatch(/stroke-dashoffset:\s*1\b/);
        expect(ausserhalb).not.toMatch(/\.(tinte|skizze|kritzel|rahmen)[^{]*\{[^}]*opacity:\s*0\b/);
    });
});
