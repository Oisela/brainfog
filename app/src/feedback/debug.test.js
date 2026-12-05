import { describe, expect, it } from "vitest";
import { mitDebug, sammleDebug } from "./debug";
const umgebung = {
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1.5,
    screen: { width: 1920, height: 1080 },
    navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0) Edg/140", language: "de-AT" },
    wurzel: {
        dataset: { theme: "dunkel", dichte: "normal", schrift: "serif", anim: "an" },
        style: { getPropertyValue: (n) => (n === "--lesetext" ? " 18px" : "") },
    },
    fokusModus: true,
    zeitzone: "Europe/Vienna",
};
describe("sammleDebug", () => {
    it("gives window size and theme for the frontmatter, the rest as lines", () => {
        const d = sammleDebug(umgebung, new Date("2026-10-29T20:15:00Z"));
        expect(d.fenster).toBe("1280x800");
        expect(d.darstellung).toBe("dunkel");
        expect(d.zeilen).toEqual([
            "Zeit: 2026-10-29T20:15:00.000Z (Europe/Vienna)",
            "Fenster: 1280x800, Pixeldichte 1.5",
            "Bildschirm: 1920x1080",
            "Darstellung: theme=dunkel, dichte=normal, schrift=serif, anim=an, lesetext=18px",
            "Fokusmodus: an",
            "Sprache: de-AT",
            "Webview: Mozilla/5.0 (Windows NT 10.0) Edg/140",
        ]);
    });
    it("works with nothing set", () => {
        const d = sammleDebug({ innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, wurzel: { dataset: {} }, fokusModus: false });
        expect(d.darstellung).toBe("");
        expect(d.zeilen).toHaveLength(3);
    });
});
describe("mitDebug", () => {
    it("puts a Debug section below the text", () => {
        expect(mitDebug("Knopf zu hoch\n", { zeilen: ["Fenster: 1x1", "Webview: a\nb"] })).toBe("Knopf zu hoch\n\n## Debug\n\n- Fenster: 1x1\n- Webview: a b\n");
        expect(mitDebug("x", { zeilen: [] })).toBe("x");
    });
});
