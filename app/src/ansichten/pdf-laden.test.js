import { describe, expect, it } from "vitest";
import { gliederungAus, linksAus } from "./pdf-laden";
describe("Inhaltsverzeichnis des PDFs (0.6, T2, F45)", () => {
    it("names each entry's page, by named or direct destination, and keeps the nesting", async () => {
        const ref = (n) => ({ num: n, gen: 0 });
        const dok = {
            getOutline: async () => [
                { title: "1 Einleitung", dest: "kap1", items: [{ title: "1.1 Motivation", dest: [ref(5), { name: "XYZ" }], items: [] }] },
                { title: "2 Störungstheorie", dest: [7, { name: "Fit" }], items: [] },
                // A link to a web page or a broken destination still stands in the list, without a page.
                { title: "Webseite", dest: null, items: [] },
                { title: "Kaputt", dest: "fehlt", items: [] },
            ],
            getDestination: async (name) => (name === "kap1" ? [ref(3)] : null),
            getPageIndex: async (r) => r.num - 1,
        };
        expect(await gliederungAus(dok)).toEqual([
            { titel: "1 Einleitung", seite: 3, unter: [{ titel: "1.1 Motivation", seite: 5, unter: [] }] },
            { titel: "2 Störungstheorie", seite: 8, unter: [] },
            { titel: "Webseite", seite: null, unter: [] },
            { titel: "Kaputt", seite: null, unter: [] },
        ]);
    });
    it("is empty for a PDF without outline", async () => {
        expect(await gliederungAus({ getOutline: async () => null, getDestination: async () => null, getPageIndex: async () => 0 })).toEqual([]);
    });
});
describe("Interne Links im PDF (0.8.9, A3, Punkt 17)", () => {
    it("resolves internal link annotations to page numbers and page-share rectangles, skipping web and broken links", async () => {
        const ref = (n) => ({ num: n, gen: 0 });
        const dok = {
            numPages: 20,
            getDestination: async (name) => (name === "kap2" ? [ref(12)] : null),
            getPageIndex: async (r) => r.num - 1,
        };
        const page = {
            getAnnotations: async () => [
                { subtype: "Link", dest: "kap2", rect: [100, 700, 300, 720] },
                { subtype: "Link", dest: [4, { name: "Fit" }], rect: [50, 600, 250, 620] },
                // External URL, non-link, broken destination, and out-of-range destination are skipped.
                { subtype: "Link", url: "https://example.org", rect: [10, 10, 50, 20] },
                { subtype: "Text", dest: "kap2", rect: [10, 10, 50, 20] },
                { subtype: "Link", dest: "fehlt", rect: [10, 10, 50, 20] },
                { subtype: "Link", dest: [99], rect: [10, 10, 50, 20] },
            ],
            getViewport: () => ({
                width: 500,
                height: 1000,
                convertToViewportRectangle: ([x1, y1, x2, y2]) => [x1, 1000 - y2, x2, 1000 - y1],
            }),
        };
        expect(await linksAus(dok, page)).toEqual([
            { seite: 12, bereich: { x: 0.2, y: 0.28, b: 0.4, h: 0.02 } },
            { seite: 5, bereich: { x: 0.1, y: 0.38, b: 0.4, h: 0.02 } },
        ]);
    });
});
