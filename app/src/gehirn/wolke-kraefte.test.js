import { describe, expect, it } from "vitest";
import { knoten, stand } from "./testdaten";
import { ALPHA_RUHE, ALPHA_WARM, baueWolke, beruhige, grenzenVon, positionen, radiusVon, ruht, schritt, trifft, } from "./wolke-kraefte";
function kante(von, nach, staerke = 0.5) {
    return { von, nach, art: "folgt", staerke, gemeinsam: 0, seit: null, zuletzt: null, frische: "ruhig" };
}
/** A brain of the size the view has to carry, with roughly twice as many lines as nodes. */
function gross(n) {
    const ks = Array.from({ length: n }, (_, i) => knoten(`k${i}`, { thema: `t${i % 27}`, stand: stand({ koennen: i % 3 === 0 ? "sitzt" : "kaum" }) }));
    const ls = [];
    for (let i = 1; i < n; i++) {
        ls.push(kante(`k${i >> 1}`, `k${i}`));
        ls.push(kante(`k${(i * 7) % n}`, `k${i}`, 0.1));
    }
    return { ks, ls };
}
describe("the cloud's simulation", () => {
    it("keeps only lines between nodes it shows, and counts them per node", () => {
        const w = baueWolke([knoten("a"), knoten("b")], [kante("a", "b"), kante("a", "weg"), kante("a", "a")]);
        expect(w.linien).toHaveLength(1);
        expect(w.punkte.map((p) => p.grad)).toEqual([1, 1]);
        expect(w.nachbarn).toEqual([[1], [0]]);
    });
    it("makes a node with more lines bigger, up to a limit", () => {
        expect(radiusVon(9)).toBeGreaterThan(radiusVon(1));
        expect(radiusVon(1)).toBeGreaterThan(radiusVon(0));
        expect(radiusVon(1000)).toBe(16);
    });
    it("gives the same picture on every run", () => {
        const { ks, ls } = gross(40);
        const a = baueWolke(ks, ls);
        const b = baueWolke(ks, ls);
        beruhige(a);
        beruhige(b);
        expect(positionen(a)).toEqual(positionen(b));
    });
    it("comes to rest and stays finite", () => {
        const { ks, ls } = gross(60);
        const w = baueWolke(ks, ls);
        expect(ruht(w)).toBe(false);
        beruhige(w);
        expect(ruht(w)).toBe(true);
        expect(w.alpha).toBeLessThanOrEqual(ALPHA_RUHE);
        expect(w.punkte.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
    });
    it("keeps connected nodes near and lets a strong line pull closer", () => {
        const ks = [knoten("a", { thema: null }), knoten("b", { thema: null })];
        const abstand = (s) => {
            const w = baueWolke(ks, [kante("a", "b", s)]);
            beruhige(w);
            return Math.hypot(w.punkte[0].x - w.punkte[1].x, w.punkte[0].y - w.punkte[1].y);
        };
        expect(abstand(1)).toBeLessThan(abstand(0));
        expect(abstand(1)).toBeLessThan(200);
    });
    it("does not stack nodes on top of each other", () => {
        const { ks, ls } = gross(120);
        const w = baueWolke(ks, ls);
        beruhige(w);
        let enger = Infinity;
        for (let i = 0; i < w.punkte.length; i++) {
            for (let j = i + 1; j < w.punkte.length; j++) {
                enger = Math.min(enger, Math.hypot(w.punkte[i].x - w.punkte[j].x, w.punkte[i].y - w.punkte[j].y));
            }
        }
        expect(enger).toBeGreaterThan(4);
    });
    it("leaves a node held by the pointer where it is", () => {
        const w = baueWolke([knoten("a"), knoten("b")], [kante("a", "b")]);
        w.punkte[0].fest = true;
        const { x, y } = w.punkte[0];
        for (let i = 0; i < 20; i++)
            schritt(w);
        expect(w.punkte[0].x).toBe(x);
        expect(w.punkte[0].y).toBe(y);
    });
    it("keeps known places and starts a new node beside its neighbour", () => {
        const alt = new Map([["a", { x: 500, y: -300 }]]);
        const w = baueWolke([knoten("a"), knoten("b")], [kante("a", "b")], alt);
        expect(w.punkte[0]).toMatchObject({ x: 500, y: -300 });
        expect(Math.hypot(w.punkte[1].x - 500, w.punkte[1].y + 300)).toBeLessThan(30);
    });
    it("finds the node at a place, the closest one and a bit around it", () => {
        const w = baueWolke([knoten("a"), knoten("b")], []);
        w.punkte[0].x = 0;
        w.punkte[0].y = 0;
        w.punkte[1].x = 8;
        w.punkte[1].y = 0;
        expect(trifft(w, 1, 0, 0)).toBe(0);
        expect(trifft(w, 7, 0, 0)).toBe(1);
        expect(trifft(w, 0, 9, 6)).toBe(0);
        expect(trifft(w, 100, 100, 6)).toBeNull();
    });
    it("frames all nodes, also an empty cloud", () => {
        expect(grenzenVon(baueWolke([], []))).toEqual({ x0: 0, y0: 0, x1: 1, y1: 1 });
        const w = baueWolke([knoten("a")], []);
        w.punkte[0].x = 10;
        w.punkte[0].y = 20;
        expect(grenzenVon(w, 5)).toEqual({ x0: 5, y0: 15, x1: 15, y1: 25 });
    });
    it("carries 300 nodes: a step stays far below a frame", () => {
        const { ks, ls } = gross(300);
        const w = baueWolke(ks, ls);
        expect(w.linien.length).toBeGreaterThan(500);
        const start = performance.now();
        for (let i = 0; i < 100; i++)
            schritt(w);
        const proSchritt = (performance.now() - start) / 100;
        expect(proSchritt).toBeLessThan(8);
    });
    it("takes the neighbours along when a node is dragged, and only them", () => {
        const w = baueWolke([knoten("a"), knoten("b"), knoten("c", { thema: "T12" })], [kante("a", "b")]);
        beruhige(w);
        const [a, b, c] = w.punkte;
        const [bx, cx] = [b.x, c.x];
        // What the pointer does: holds the node at a far place, and the heat stays up.
        const ziel = a.x + 500;
        a.x = ziel;
        a.fest = true;
        for (let i = 0; i < 60; i++) {
            w.alpha = ALPHA_WARM;
            schritt(w);
        }
        expect(a.x).toBe(ziel);
        expect(b.x - bx).toBeGreaterThan(100);
        expect(Math.abs(b.x - bx)).toBeGreaterThan(Math.abs(c.x - cx) * 2);
    });
    it("gives each area its anchor, so a color behind the cloud has one place", () => {
        const ks = Array.from({ length: 40 }, (_, i) => knoten(`k${i}`, { thema: `t${i % 4}`, fach: `f${i % 2}` }));
        const w = baueWolke(ks, [], undefined, (k) => (k.fach === "f0" ? 0 : 1));
        beruhige(w);
        const mitte = (g) => {
            const liste = w.punkte.filter((p) => p.gebiet === g);
            return liste.reduce((s, p) => s + p.y, 0) / liste.length;
        };
        expect(Math.abs(mitte(0) - mitte(1))).toBeGreaterThan(100);
    });
});
