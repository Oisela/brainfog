import { describe, expect, it } from "vitest";
import { begrenze, einpassen, GROESSTER_ZOOM, KLEINSTER_ZOOM, mitte, nachbar, verschiebe, zeige, zoome, zoomeMitte, } from "./kamera";
import { KNOTEN_B, KNOTEN_H } from "./layout";
const SICHT = { b: 1000, h: 800, links: 100, oben: 50 };
const r = { x0: 0, y0: 0, x1: 2000, y1: 400 };
function aufSchirm(c, x, y) {
    return [x * c.k + c.dx, y * c.k + c.dy];
}
describe("einpassen", () => {
    it("shows the whole rectangle next to axis and header", () => {
        const c = einpassen(r, SICHT);
        const [x0, y0] = aufSchirm(c, r.x0, r.y0);
        const [x1, y1] = aufSchirm(c, r.x1, r.y1);
        expect(x0).toBeGreaterThanOrEqual(SICHT.links);
        expect(x1).toBeLessThanOrEqual(SICHT.b);
        expect(y0).toBeGreaterThanOrEqual(SICHT.oben);
        expect(y1).toBeLessThanOrEqual(SICHT.h);
        expect((x0 + x1) / 2).toBeCloseTo((SICHT.links + SICHT.b) / 2);
    });
    it("does not blow up a small graph", () => {
        expect(einpassen({ x0: 0, y0: 0, x1: 100, y1: 50 }, SICHT).k).toBe(1);
    });
    it("survives an empty graph", () => {
        expect(Number.isFinite(einpassen({ x0: 0, y0: 0, x1: 0, y1: 0 }, SICHT).k)).toBe(true);
    });
});
describe("zoome", () => {
    it("keeps the point under the pointer in place", () => {
        const c = { dx: 40, dy: -30, k: 0.5 };
        const z = zoome(c, 2, 300, 200);
        const welt = [(300 - c.dx) / c.k, (200 - c.dy) / c.k];
        const [x, y] = aufSchirm(z, welt[0], welt[1]);
        expect(x).toBeCloseTo(300);
        expect(y).toBeCloseTo(200);
        expect(z.k).toBe(1);
    });
    it("stays within its limits", () => {
        const c = { dx: 0, dy: 0, k: 1 };
        expect(zoome(c, 100, 0, 0).k).toBe(GROESSTER_ZOOM);
        expect(zoome(c, 0.001, 0, 0).k).toBe(KLEINSTER_ZOOM);
        // At the limit nothing moves any more.
        expect(zoome({ ...c, k: GROESSTER_ZOOM }, 2, 300, 200)).toEqual({ dx: 0, dy: 0, k: GROESSTER_ZOOM });
    });
    it("zooms around the middle of the visible part", () => {
        const c = { dx: 0, dy: 0, k: 1 };
        const z = zoomeMitte(c, 2, SICHT);
        expect(z.dx).toBe(-550);
        expect(z.dy).toBe(-425);
    });
});
describe("begrenze", () => {
    it("leaves a normal position alone", () => {
        const c = einpassen(r, SICHT);
        expect(begrenze(c, r, SICHT)).toEqual(c);
    });
    it("keeps a piece of the graph in view", () => {
        const weg = begrenze(verschiebe({ dx: 0, dy: 0, k: 1 }, -99999, -99999), r, SICHT);
        const [x1, y1] = aufSchirm(weg, r.x1, r.y1);
        expect(x1).toBeGreaterThan(SICHT.links);
        expect(y1).toBeGreaterThan(SICHT.oben);
        const hin = begrenze(verschiebe({ dx: 0, dy: 0, k: 1 }, 99999, 99999), r, SICHT);
        const [x0, y0] = aufSchirm(hin, r.x0, r.y0);
        expect(x0).toBeLessThan(SICHT.b);
        expect(y0).toBeLessThan(SICHT.h);
    });
});
describe("zeige", () => {
    const c = { dx: 200, dy: 100, k: 1 };
    it("does not move for a node already in view", () => {
        expect(zeige(c, { x: 100, y: 100 }, SICHT)).toEqual(c);
    });
    it("moves just far enough for a node outside", () => {
        const n = zeige(c, { x: 5000, y: 5000 }, SICHT);
        const [x, y] = aufSchirm(n, 5000 + KNOTEN_B, 5000 + KNOTEN_H);
        expect(x).toBeLessThanOrEqual(SICHT.b);
        expect(x).toBeGreaterThan(SICHT.b - 40);
        expect(y).toBeLessThanOrEqual(SICHT.h);
    });
    it("never hides a node under the axis or the header", () => {
        const n = zeige(c, { x: -500, y: -500 }, SICHT);
        const [x, y] = aufSchirm(n, -500, -500);
        expect(x).toBeGreaterThanOrEqual(SICHT.links);
        expect(y).toBeGreaterThanOrEqual(SICHT.oben);
    });
});
describe("walking with the keyboard", () => {
    //   o
    // a m b
    //   u
    const punkte = new Map([
        ["m", { x: 200, y: 200 }],
        ["a", { x: 0, y: 200 }],
        ["b", { x: 400, y: 210 }],
        ["o", { x: 210, y: 0 }],
        ["u", { x: 190, y: 400 }],
    ]);
    it("finds the neighbour in each direction", () => {
        expect(nachbar(punkte, "m", "links")).toBe("a");
        expect(nachbar(punkte, "m", "rechts")).toBe("b");
        expect(nachbar(punkte, "m", "hoch")).toBe("o");
        expect(nachbar(punkte, "m", "runter")).toBe("u");
    });
    it("stops at the edge of the graph", () => {
        expect(nachbar(punkte, "a", "links")).toBeNull();
        expect(nachbar(punkte, "o", "hoch")).toBeNull();
        expect(nachbar(punkte, "fehlt", "hoch")).toBeNull();
    });
    it("starts at the node in the middle of the view", () => {
        const c = { dx: 0, dy: 0, k: 1 };
        expect(mitte(punkte, c, { b: 532, h: 456, links: 0, oben: 0 })).toBe("m");
        expect(mitte(new Map(), c, SICHT)).toBeNull();
    });
});
