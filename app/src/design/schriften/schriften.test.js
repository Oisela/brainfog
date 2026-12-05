import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const hier = (datei) => new URL(datei, import.meta.url);
const css = readFileSync(hier("./schriften.css"), "utf8");
const tokens = readFileSync(hier("../tokens.css"), "utf8");
// Every bundled family with its licence text beside the files (CLAUDE.md: fonts only under OFL-1.1).
const LIZENZ = {
    Inter: "OFL-inter.txt",
    "Playpen Sans": "OFL-playpen-sans.txt",
    "Atkinson Hyperlegible Next": "OFL-atkinson-hyperlegible-next.txt",
    "Atkinson Hyperlegible Mono": "OFL-atkinson-hyperlegible-mono.txt",
    "STIX Two Text": "OFL-stix-two-text.txt",
};
describe("bundled fonts", () => {
    it("ships every file the stylesheet names, and nothing from the net", () => {
        const dateien = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
        expect(dateien.length).toBeGreaterThan(0);
        for (const d of dateien) {
            expect(d, d).toMatch(/^\.\/[\w-]+\.woff2$/);
            expect(existsSync(hier(d)), d).toBe(true);
        }
    });
    it("has the OFL text beside every family", () => {
        const familien = new Set([...css.matchAll(/font-family:\s*"([^"]+)"/g)].map((m) => m[1]));
        expect([...familien].sort()).toEqual(Object.keys(LIZENZ).sort());
        for (const datei of Object.values(LIZENZ)) {
            expect(readFileSync(hier(`./${datei}`), "utf8"), datei).toContain("SIL Open Font License, Version 1.1");
        }
    });
    it("sets Inter for the interface and a bundled handwriting for margin notes (0.8.20, A1)", () => {
        expect(tokens).toMatch(/--sans:\s*"Inter",/);
        expect(tokens).toMatch(/--hand:\s*"Playpen Sans",/);
        // Atkinson stays selectable as the reading font.
        expect(tokens).toMatch(/:root\[data-schrift="atkinson"\]\s*\{\s*--lesefont:\s*var\(--atkinson\);/);
        // No font the app does not bundle is named first: an installed copy would change the look.
        expect(tokens.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/Excalifont|Virgil/);
    });
});
