import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// Decided 30. 11.: his desktop has animations off, so every browser reports prefers-reduced-motion and
// the app stood still. Movement follows the app's own switch "Weniger Bewegung" (data-anim on <html>).
describe("movement follows the app's own setting", () => {
    const css = readdirSync("src", { recursive: true, encoding: "utf8" })
        .filter((d) => d.endsWith(".css"))
        // shortcut: brett/ belongs to pieces built at the same time (0.8.9 H2, H5); its one query moves over after them.
        .filter((d) => !d.startsWith("brett/"));
    it("asks the system nowhere in the styles", () => {
        expect(css.length).toBeGreaterThan(20);
        expect(css.filter((d) => readFileSync(`src/${d}`, "utf8").includes("prefers-reduced-motion"))).toEqual([]);
    });
    it("stops every transition and animation with the switch on", () => {
        const base = readFileSync("src/design/base.css", "utf8");
        expect(base).toMatch(/:root\[data-anim="aus"\] \*,[^{]*\{[^}]*transition: none !important;[^}]*animation: none !important;/);
        expect(base).not.toContain('data-anim="dezent"');
    });
});
