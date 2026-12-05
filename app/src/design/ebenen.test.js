import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
const lies = (pfad) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const tokensCss = lies("./tokens.css");
const layoutCss = lies("../layout/layout.css");
const ERWARTETE_SKALA = {
    "--z-grund": "0",
    "--z-inhalt": "1",
    "--z-leiste": "2",
    "--z-vollbild": "10",
    "--z-schwebend": "30",
    "--z-dialog": "40",
    "--z-pause": "50",
    "--z-entwicklung": "100",
    "--z-feedback": "200",
};
const ERLAUBTE_Z_TOKENS = Object.keys(ERWARTETE_SKALA);
function sammleCssDateien(ordner) {
    const ergebnis = [];
    for (const datei of readdirSync(ordner)) {
        const voll = join(ordner, datei);
        if (statSync(voll).isDirectory()) {
            ergebnis.push(...sammleCssDateien(voll));
        }
        else if (datei.endsWith(".css") && !datei.endsWith("tokens.css")) {
            ergebnis.push(voll);
        }
    }
    return ergebnis;
}
describe("Ebenen-Skala (--z-*) und Scrollflächen (UI-EBENEN)", () => {
    it("definiert die Ebenen-Skala vollständig in tokens.css (D5)", () => {
        for (const [token, wert] of Object.entries(ERWARTETE_SKALA)) {
            const muster = new RegExp(`${token}:\\s*${wert};`);
            expect(tokensCss).toMatch(muster);
        }
    });
    it("alle z-index-Werte nutzen ausschließlich erlaubte --z-*-Tokens", () => {
        const appSrc = fileURLToPath(new URL("..", import.meta.url));
        const dateien = sammleCssDateien(appSrc);
        const ungueltige = [];
        for (const datei of dateien) {
            const inhalt = readFileSync(datei, "utf8");
            const zeilen = inhalt.split("\n");
            zeilen.forEach((zeile, idx) => {
                const treffer = /\bz-index:\s*var\((--[\w-]+)\)/.exec(zeile);
                if (treffer) {
                    const token = treffer[1];
                    if (!ERLAUBTE_Z_TOKENS.includes(token)) {
                        ungueltige.push(`${datei}:${idx + 1}: unbekanntes Token ${token}`);
                    }
                }
            });
        }
        expect(ungueltige).toEqual([]);
    });
    it("scrollbar-gutter: stable ist auf dem Hauptbereich definiert (D8)", () => {
        expect(layoutCss).toMatch(/\.hauptbereich\s*\{[^}]*scrollbar-gutter:\s*stable;/);
    });
});
