import { describe, expect, it } from "vitest";
import { topfKnoten, topfPsi, topfZustand, topfZustandUnendlich } from "./topf";

describe("topfZustand", () => {
  it("solves the matching condition of the finite well", () => {
    const z0 = 6;
    const eins = topfZustand(1, z0)!;
    expect(eins.z * Math.tan(eins.z)).toBeCloseTo(eins.kappaA, 6);
    const zwei = topfZustand(2, z0)!;
    expect(-zwei.z / Math.tan(zwei.z)).toBeCloseTo(zwei.kappaA, 6);
    expect(eins.z * eins.z + eins.kappaA * eins.kappaA).toBeCloseTo(z0 * z0, 9);
  });

  it("keeps every state below the one of the infinite well", () => {
    for (const n of [1, 2, 3]) {
      const endlich = topfZustand(n, 4.4)!;
      expect(endlich.z).toBeLessThan(topfZustandUnendlich(n).z);
      expect(endlich.z).toBeGreaterThan(((n - 1) * Math.PI) / 2);
    }
  });

  it("approaches the infinite well for very high walls", () => {
    expect(topfZustand(3, 4000)!.z).toBeCloseTo((3 * Math.PI) / 2, 2);
  });

  it("returns null when the well cannot bind the state", () => {
    expect(topfZustand(3, 3)).toBeNull();
    expect(topfZustand(1, 0.2)).not.toBeNull();
  });
});

describe("topfPsi and topfKnoten", () => {
  it("is continuous at the wall and decays outside", () => {
    const zustand = topfZustand(2, 4.4)!;
    expect(topfPsi(2, zustand, 1.0000001)).toBeCloseTo(topfPsi(2, zustand, 1), 5);
    expect(Math.abs(topfPsi(2, zustand, 1.5))).toBeLessThan(Math.abs(topfPsi(2, zustand, 1)));
    expect(topfPsi(2, zustand, -1.2)).toBeCloseTo(-topfPsi(2, zustand, 1.2), 12);
  });

  it("vanishes outside infinitely high walls", () => {
    expect(topfPsi(1, topfZustandUnendlich(1), 1.3)).toBe(0);
  });

  it("has n − 1 nodes inside the well", () => {
    for (const n of [1, 2, 3]) {
      expect(topfKnoten(n, topfZustand(n, 4.4)!)).toHaveLength(n - 1);
      expect(topfKnoten(n, topfZustandUnendlich(n))).toHaveLength(n - 1);
    }
  });
});
