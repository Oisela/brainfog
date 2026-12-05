import { describe, expect, it } from "vitest";
import paket from "../../package.json";
import { zielAuf } from "./logik";
import { NEUIGKEITEN } from "./neuigkeiten";
// The real release texts: a typo in `ziel` would leave "Zeigen" silently dead.
describe("NEUIGKEITEN", () => {
    it("has entries for the version in package.json", () => {
        expect(NEUIGKEITEN[paket.version]?.length).toBeGreaterThan(0);
    });
    it("leads every ziel to a real place and never reuses an id", () => {
        const alle = Object.values(NEUIGKEITEN).flat();
        for (const n of alle)
            if (n.ziel)
                expect(zielAuf(n.ziel), n.id).not.toBeNull();
        expect(new Set(alle.map((n) => n.id)).size).toBe(alle.length);
    });
});
