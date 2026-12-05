// @vitest-environment happy-dom
// The fit of an applet page in a tile (AR1): `einpassen.js`, run as the frame page runs it.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
const code = readFileSync(`${__dirname}/einpassen.js`, "utf8");
const bild = () => new Promise((fertig) => requestAnimationFrame(() => fertig()));
const zoom = () => document.body.style.getPropertyValue("zoom");
afterEach(() => {
    vi.restoreAllMocks();
    delete document.documentElement.dataset.einpassen;
    document.body.style.removeProperty("zoom");
});
// A tile of `kachel` size and an applet page whose content is `inhalt` big (a fixed canvas), or
// follows the tile (a responsive applet: content = tile).
function lauf(kachel, inhalt, einpassen = true) {
    if (einpassen)
        document.documentElement.dataset.einpassen = "1";
    const [b, h] = kachel;
    const [ib, ih] = inhalt === "folgt" ? kachel : inhalt;
    Object.defineProperty(window, "innerWidth", { value: b, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: h, configurable: true });
    // Without zoom the content is `inhalt` big; with it the page shrinks as the browser would.
    const z = () => Number(document.body.style.getPropertyValue("zoom") || 1);
    Object.defineProperty(document.documentElement, "scrollWidth", { get: () => Math.max(b, ib * z()), configurable: true });
    Object.defineProperty(document.documentElement, "scrollHeight", { get: () => Math.max(h, ih * z()), configurable: true });
    new Function(code)();
}
describe("einpassen.js (AR1)", () => {
    it("draws an applet with a fixed canvas smaller in a small tile, whole in both directions", async () => {
        lauf([500, 400], [1000, 600]);
        await bild();
        expect(Number(zoom())).toBeCloseTo(0.5);
    });
    it("leaves the same applet at its size in a large tile", async () => {
        lauf([2000, 1200], [1000, 600]);
        await bild();
        expect(zoom()).toBe("");
    });
    it("leaves a responsive applet alone, in a small and a large tile", async () => {
        lauf([500, 300], "folgt");
        await bild();
        expect(zoom()).toBe("");
        lauf([2000, 1200], "folgt");
        await bild();
        expect(zoom()).toBe("");
    });
    it("does not go below half size: it scrolls instead", async () => {
        lauf([300, 200], [1500, 900]);
        await bild();
        expect(Number(zoom())).toBeCloseTo(0.5);
    });
    it("does nothing outside a tile", async () => {
        lauf([500, 400], [1000, 600], false);
        await bild();
        expect(zoom()).toBe("");
    });
});
