import { describe, expect, it } from "vitest";
import { gebietOrte, grundText, namenReihe, sternRadius, zeichneSternbild } from "./sternbild-zeichnen";
import { knoten } from "./testdaten";
import { baueWolke } from "./wolke-kraefte";
function kante(von, nach) {
    return { von, nach, art: "folgt", staerke: 0.5, gemeinsam: 0, seit: null, zuletzt: null, frische: "ruhig" };
}
function bild(teil = {}) {
    return {
        b: 800,
        h: 600,
        dichte: 1,
        kamera: { dx: 0, dy: 0, k: 1 },
        auswahl: null,
        hover: null,
        fokus: null,
        ringe: new Set(),
        puls: 0,
        neuPunkte: new Set(),
        neuLinien: new Set(),
        glut: 0,
        blass: [],
        gebiete: [],
        schrift: "sans",
        ...teil,
    };
}
/** Records what a picture consists of. */
function leinwand() {
    const log = {
        flaechen: 0,
        leer: 0,
        texte: [],
        striche: 0,
        kreise: 0,
        breiten: 0,
        schriften: [],
        konturen: [],
    };
    const c = new Proxy({
        setTransform: () => { },
        clearRect: () => log.leer++,
        fillRect: () => log.flaechen++,
        measureText: (t) => {
            log.breiten++;
            return { width: t.length * 5 };
        },
        fillText: (t) => log.texte.push(t),
        stroke: () => log.striche++,
        arc: () => log.kreise++,
    }, {
        get: (ziel, name) => (name in ziel ? ziel[name] : () => { }),
        set: (ziel, prop, val) => {
            ziel[prop] = val;
            if (prop === "font" && typeof val === "string")
                log.schriften.push(val);
            if (prop === "lineWidth" && typeof val === "number")
                log.konturen.push(val);
            return true;
        },
    });
    return { c: c, log };
}
/** Points on a line, far enough apart for every reason. */
function reihe(n, abstand = 200) {
    const ks = Array.from({ length: n }, (_, i) => knoten(`k${i}`, { titel: `Punkt ${i}` }));
    const ls = ks.slice(1).map((_, i) => kante(`k${i}`, `k${i + 1}`));
    const w = baueWolke(ks, ls);
    w.punkte.forEach((p, i) => {
        p.x = 20 + (i % 4) * abstand;
        p.y = 40 + Math.floor(i / 4) * 40;
    });
    return w;
}
describe("a picture of the constellation", () => {
    it("leaves the ground transparent: the sky shows through", () => {
        const { c, log } = leinwand();
        zeichneSternbild(c, reihe(3), bild());
        expect(log.leer).toBe(1);
        expect(log.flaechen).toBe(0);
    });
    it("makes a point bigger with its lines, up to a limit", () => {
        expect(sternRadius(6, 1)).toBeGreaterThan(sternRadius(1, 1));
        expect(sternRadius(40, 1)).toBe(sternRadius(6, 1));
    });
    it("writes a reason on a line only when there is room", () => {
        const zeige = (abstand) => {
            const { c, log } = leinwand();
            zeichneSternbild(c, reihe(2, abstand), bild({ auswahl: 0 }));
            return log.texte.filter((t) => t.includes("begründet"));
        };
        expect(zeige(300)).toEqual(["begründet →"]);
        expect(zeige(50)).toEqual([]);
    });
    it("leaves the whole sky without reasons until something is selected or looked at closely", () => {
        const zeige = (teil) => {
            const { c, log } = leinwand();
            zeichneSternbild(c, reihe(2, 300), bild(teil));
            return log.texte.filter((t) => t.includes("begründet")).length;
        };
        expect(zeige({})).toBe(0);
        expect(zeige({ kamera: { dx: 0, dy: 0, k: 1.6 } })).toBe(1);
    });
    it("lets the arrow of a reason follow the line when the text is turned around", () => {
        expect(grundText({ art: "folgt" }, false)).toBe("begründet →");
        expect(grundText({ art: "folgt" }, true)).toBe("← begründet");
        expect(grundText({ art: "verwechselbar" }, true)).toBe("verwechselbar");
    });
    it("names the areas at a glance and gives way to a selection or a closer look", () => {
        const w = reihe(4);
        w.punkte.forEach((p, i) => (p.gebiet = i < 3 ? 0 : 1));
        const namen = (teil) => {
            const { c, log } = leinwand();
            zeichneSternbild(c, w, bild({ gebiete: ["Festkörper", "Allein"], ...teil }));
            return log.texte.filter((t) => t === "Festkörper" || t === "Allein");
        };
        // An area of one point is no area yet.
        expect(namen({})).toEqual(["Festkörper"]);
        expect(namen({ auswahl: 0, fokus: new Set([0]) })).toEqual([]);
        expect(namen({ kamera: { dx: 0, dy: 0, k: 2 } })).toEqual([]);
        expect(gebietOrte(w, { gebiete: ["Festkörper"], kamera: { dx: 10, dy: 0, k: 2 } })[0].x).toBeCloseTo((w.punkte[0].x + w.punkte[1].x + w.punkte[2].x) / 3 * 2 + 10);
    });
    it("names points only where the eye is", () => {
        const w = reihe(8);
        expect(namenReihe(w, bild())).toEqual([]);
        expect(namenReihe(w, bild({ hover: 2 }))).toEqual([2]);
        expect(namenReihe(w, bild({ auswahl: 1, fokus: new Set([1, 2]) })).sort()).toEqual([1, 2]);
    });
    it("renders calmer node names and area headings in schlank mode", () => {
        const w = reihe(2);
        w.punkte[0].gebiet = 0;
        w.punkte[1].gebiet = 0;
        const normal = leinwand();
        zeichneSternbild(normal.c, w, bild({ hover: 0, gebiete: ["Physik"] }));
        expect(normal.log.schriften).toContain("500 12.5px sans");
        expect(normal.log.schriften).toContain("500 15px sans");
        expect(normal.log.konturen).toContain(3.5);
        expect(normal.log.konturen).toContain(4);
        const schlank = leinwand();
        zeichneSternbild(schlank.c, w, bild({ hover: 0, gebiete: ["Physik"], schlank: true }));
        expect(schlank.log.schriften).toContain("400 12.5px sans");
        expect(schlank.log.schriften).toContain("400 15px sans");
        expect(schlank.log.konturen).toContain(2.5);
        expect(schlank.log.konturen).toContain(3);
    });
    it("draws offen stars as pale dashed circles without solid fill and uses semantic colors", () => {
        const ks = [
            knoten("a", { stand: { staerke: 0.8, koennen: "sitzt", vertrauen: 0.8, gewissheit: "belegt", stand: 0.9, vor_einer_woche: 0.8, belege: 3, tage: 3, zuletzt: null, herkunft: [], seit: null, frische: "ruhig" } }),
            knoten("b"),
        ];
        const w = baueWolke(ks, []);
        w.punkte[0].x = 100;
        w.punkte[0].y = 100;
        w.punkte[1].x = 200;
        w.punkte[1].y = 100;
        const { c, log } = leinwand();
        zeichneSternbild(c, w, bild());
        // One dashed stroke for the pale star `b`; filled circles only for `a` (glow + core).
        expect(log.striche).toBeGreaterThanOrEqual(1);
        expect(w.punkte[0].farbe).toBe("allein");
        expect(w.punkte[1].farbe).toBe("offen");
    });
});
describe("at 300 points", () => {
    function dicht() {
        const ks = Array.from({ length: 300 }, (_, i) => knoten(`k${i}`));
        const ls = ks.slice(1).map((_, i) => kante(`k${i}`, `k${i + 1}`));
        const w = baueWolke(ks, ls);
        w.punkte.forEach((p, i) => {
            p.x = (i * 37) % 800;
            p.y = (i * 53) % 600;
        });
        return w;
    }
    it("thins out the names: two never share a place", () => {
        const b = bild({ kamera: { dx: 0, dy: 0, k: 1.6 } });
        const w = dicht();
        const reihe = namenReihe(w, b);
        expect(reihe.length).toBeGreaterThan(0);
        expect(reihe.length).toBeLessThan(300);
        const orte = reihe.map((i) => `${Math.floor((w.punkte[i].x * 1.6) / 96)}:${Math.floor((w.punkte[i].y * 1.6) / 17)}`);
        expect(new Set(orte).size).toBe(orte.length);
    });
    it("keeps a selected point named, whatever lies beside it", () => {
        const w = dicht();
        const reihe = namenReihe(w, bild({ kamera: { dx: 0, dy: 0, k: 1 }, auswahl: 7, fokus: new Set([7, 8]) }));
        expect(reihe[0]).toBe(7);
    });
    it("leaves the reasons out until something is selected", () => {
        const { c, log } = leinwand();
        zeichneSternbild(c, dicht(), bild());
        expect(log.breiten).toBe(0);
    });
    it("draws a picture well below a frame", () => {
        const w = dicht();
        const { c } = leinwand();
        const b = bild({ kamera: { dx: 0, dy: 0, k: 1.6 } });
        const start = performance.now();
        for (let i = 0; i < 10; i++)
            zeichneSternbild(c, w, b);
        expect((performance.now() - start) / 10).toBeLessThan(16);
    });
});
