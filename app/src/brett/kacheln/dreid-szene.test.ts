import { describe, expect, it, vi } from "vitest";
import type { BrettElement } from "../../../../typen/BrettElement";
import * as ausdruck from "./ausdruck";
import { baueDreidSzene } from "./dreid-szene";

type Dreid = Extract<BrettElement, { art: "dreid" }>;

const basis = (mehr: Partial<Dreid> = {}): Dreid => ({
  art: "dreid",
  id: "d1",
  x: 0,
  y: 0,
  b: 40,
  h: 40,
  ...mehr,
});

describe("dreid-szene", () => {
  it("defaults bereich to 5 when omitted", () => {
    const s = baueDreidSzene(basis({ pfeile: [{ von: [0, 0, 0], nach: [1, 0, 0] }] }));
    expect(s.bereich).toBe(5);
  });

  it("produces at most 27 arrows for gitter 3 and scales longest to 0.9 grid spacings", () => {
    const s = baueDreidSzene(
      basis({
        bereich: 5,
        feld: { x: "x", y: "y", z: "z", gitter: 3 },
      }),
    );
    expect(s.fehler).toBeUndefined();
    // (0,0,0) has length 0 and is dropped -> 26 arrows <= 27
    expect(s.feldPfeile.length).toBeLessThanOrEqual(27);
    expect(s.feldPfeile.length).toBe(26);
    // Grid spacing for bereich=5, gitter=3 is (2*5)/(3-1) = 5 -> max arrow = 0.9 * 5 = 4.5
    const laengen = s.feldPfeile.map((p) =>
      Math.hypot(p.nach[0] - p.von[0], p.nach[1] - p.von[1], p.nach[2] - p.von[2]),
    );
    expect(Math.max(...laengen)).toBeCloseTo(4.5, 9);
    expect(s.feldPfeile.every((p) => p.farbe === "accent")).toBe(true);
  });

  it("recomputes field arrows when slider values change", () => {
    const el = basis({
      feld: { x: "q", y: "1", z: "0", gitter: 2 },
      regler: [{ name: "q", von: -2, bis: 2, wert: 1 }],
    });
    const s1 = baueDreidSzene(el, { q: 1 });
    const s2 = baueDreidSzene(el, { q: -2 });
    const dx1 = s1.feldPfeile[0].nach[0] - s1.feldPfeile[0].von[0];
    const dy1 = s1.feldPfeile[0].nach[1] - s1.feldPfeile[0].von[1];
    const dx2 = s2.feldPfeile[0].nach[0] - s2.feldPfeile[0].von[0];
    const dy2 = s2.feldPfeile[0].nach[1] - s2.feldPfeile[0].von[1];
    expect(dx1 / dy1).toBeCloseTo(1, 9);
    expect(dx2 / dy2).toBeCloseTo(-2, 9);
  });

  it("drops NaN, Infinity, and zero-length field points", () => {
    const s = baueDreidSzene(
      basis({
        bereich: 2,
        feld: { x: "1/x", y: "sqrt(y)", z: "0", gitter: 3 },
      }),
    );
    // Only points with x != 0 (2 of 3) and y >= 0 (2 of 3) across 3 z values -> 2*2*3 = 12 points
    expect(s.feldPfeile).toHaveLength(12);
    for (const p of s.feldPfeile) {
      expect(p.nach.every(Number.isFinite)).toBe(true);
    }
  });

  it("reports an error and drops field arrows on unknown name while keeping bodies and arrows", () => {
    const s = baueDreidSzene(
      basis({
        koerper: [{ form: "kugel", ort: [0, 0, 0], mass: [2, 2, 2] }],
        pfeile: [{ von: [0, 0, 0], nach: [1, 1, 1], text: "$\\vec{v}$" }],
        feld: { x: "unbekannt * x", y: "y", z: "z", gitter: 3 },
      }),
    );
    expect(s.fehler).toBeTruthy();
    expect(s.feldPfeile).toEqual([]);
    expect(s.koerper).toHaveLength(1);
    expect(s.koerper[0].farbe).toBe("accent");
    expect(s.pfeile).toHaveLength(1);
    expect(s.pfeile[0].farbe).toBe("ink");
  });

  it("drops explicit arrows of length 0", () => {
    const s = baueDreidSzene(
      basis({
        pfeile: [
          { von: [1, 2, 3], nach: [1, 2, 3] },
          { von: [0, 0, 0], nach: [0, 0, 2], farbe: "rot", text: "z" },
        ],
      }),
    );
    expect(s.pfeile).toHaveLength(1);
    expect(s.pfeile[0].farbe).toBe("rot");
    expect(s.pfeile[0].text).toBe("z");
  });

  it("memoizes field expression parsing across 20 slider ticks for gitter=7 (3 calls total)", () => {
    const parseSpy = vi.spyOn(ausdruck, "parseAusdruck");
    try {
      const el = basis({
        bereich: 3,
        feld: { x: "a*x + 0.1", y: "a*y - 0.2", z: "a*z + 0.3", gitter: 7 },
        regler: [{ name: "a", von: -2, bis: 2, wert: 1 }],
      });

      let ersterDx = 0;
      let letzterDx = 0;
      for (let i = 0; i < 20; i++) {
        const a = -2 + (i + 1) * 0.2;
        const s = baueDreidSzene(el, { a });
        expect(s.fehler).toBeUndefined();
        expect(s.feldPfeile).toHaveLength(343);
        const dx = s.feldPfeile[0].nach[0] - s.feldPfeile[0].von[0];
        if (i === 0) ersterDx = dx;
        if (i === 19) letzterDx = dx;
      }

      expect(parseSpy).toHaveBeenCalledTimes(3);
      expect(ersterDx).not.toBeCloseTo(letzterDx, 6);

      // Changing the expression invalidates the cache and reparses.
      baueDreidSzene({ ...el, feld: { ...el.feld!, x: "a*x + 0.5" } }, { a: 1 });
      expect(parseSpy).toHaveBeenCalledTimes(6);
    } finally {
      parseSpy.mockRestore();
    }
  });
});
