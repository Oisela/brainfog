import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// Measured in WebKit on a whiteboard of 31 tiles (#956): with one selector on the `style` attribute,
// every change of an inline style (each frame of a pan or zoom) took 0.5 s instead of 30 ms. And a rule
// on `:active` (or `:hover`) of the board's room or world reaches every tile when it sets an inherited
// property like `cursor`: 1.2 s of work a click instead of 0.2 s.
describe("CSS of the app", () => {
    const mit = (muster) => readdirSync("src", { recursive: true, encoding: "utf8" })
        .filter((d) => d.endsWith(".css"))
        .filter((d) => muster.test(readFileSync(`src/${d}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")));
    it("never selects by the style attribute", () => {
        expect(mit(/\[\s*style\b/)).toEqual([]);
    });
    it("restyles nothing of the whiteboard as a whole on a press or under the pointer", () => {
        expect(mit(/\.brett-(raum|welt)[^\s,{>+~]*:(active|hover)/)).toEqual([]);
    });
});
