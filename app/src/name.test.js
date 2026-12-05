import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// Read from the app folder, like the other file tests (0.8.7, test points 18 and 19).
describe("the app is called Brainfog", () => {
    it("shows no old name in the interface", () => {
        const dateien = readdirSync("src", { recursive: true, encoding: "utf8" })
            .filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$/.test(f))
            .map((f) => `src/${f}`);
        const alt = ["index.html", ...dateien].filter((f) => readFileSync(f, "utf8").includes("Lernplattform"));
        expect(alt).toEqual([]);
    });
    it("names program and window Brainfog but keeps the identifier", () => {
        const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
        expect(conf.productName).toBe("Brainfog");
        expect(conf.app.windows[0].title).toBe("Brainfog");
        // Settings and vault list live under this identifier; changing it would lose them.
        expect(conf.identifier).toBe("at.oisela.lernplattform");
        expect(readFileSync("index.html", "utf8")).toContain("<title>Brainfog</title>");
    });
});
