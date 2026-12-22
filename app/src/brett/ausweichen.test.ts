import { describe, expect, it } from "vitest";
import { ausweichen, platzMachen } from "./ausweichen";

describe("ausweichen", () => {
  const tafel = { x: 0, y: 0, b: 100, h: 100 };

  it("leaves a free drop where it is", () => {
    expect(ausweichen({ x: 300, y: 0, b: 50, h: 50 }, [tafel])).toEqual([0, 0]);
  });

  it("moves a drop on a tile to the nearest side with the gap", () => {
    // Dropped mostly right of the tile: out to the right is shortest (110 - 80 = 30).
    expect(ausweichen({ x: 80, y: 20, b: 50, h: 50 }, [tafel])).toEqual([30, 0]);
  });

  it("never lands on any of several tiles", () => {
    const andere = [tafel, { x: 110, y: 0, b: 100, h: 100 }, { x: 0, y: 110, b: 210, h: 100 }];
    const k = { x: 60, y: 60, b: 80, h: 80 };
    const [dx, dy] = ausweichen(k, andere);
    const n = { ...k, x: k.x + dx, y: k.y + dy };
    for (const a of andere) expect(n.x + n.b <= a.x || a.x + a.b <= n.x || n.y + n.h <= a.y || a.y + a.h <= n.y).toBe(true);
  });

  it("evades large tiles directly to the nearest free edge without stalling (#2449)", () => {
    const gross = { x: 0, y: 0, b: 1400, h: 1400 };
    const k = { x: 1300, y: 500, b: 560, h: 760 };
    // Right of `gross` is 1410 - 1300 = 110, even though the obstacle itself is wider than 1200 px.
    expect(ausweichen(k, [gross])).toEqual([110, 0]);
  });
});

describe("platzMachen", () => {
  const fest = { x: 0, y: 0, b: 100, h: 100 };
  const frei = (a: typeof fest, b: typeof fest) => a.x + a.b <= b.x || b.x + b.b <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

  it("moves only what lies in the room, onto nothing else", () => {
    const teile = new Map([["a", { x: 20, y: 20, b: 50, h: 50 }], ["b", { x: 50, y: 60, b: 80, h: 80 }], ["c", { x: -60, y: 0, b: 50, h: 100 }], ["d", { x: 400, y: 0, b: 50, h: 50 }]]);
    const schub = platzMachen(fest, teile);
    expect([...schub.keys()]).toEqual(["a", "b"]);
    const boxen = [fest, ...[...teile].map(([id, k]) => ({ ...k, x: k.x + (schub.get(id)?.[0] ?? 0), y: k.y + (schub.get(id)?.[1] ?? 0) }))];
    boxen.forEach((a, i) => boxen.slice(i + 1).forEach((b) => expect(frei(a, b)).toBe(true)));
  });

  it("goes left of everything when no spot nearby is free", () => {
    const mauer = { x: -5000, y: -5000, b: 10000, h: 10000 };
    const schub = platzMachen(fest, new Map([["a", { x: 20, y: 20, b: 6000, h: 6000 }], ["m", { ...mauer, x: 110 }], ["l", { ...mauer, x: -10010 }]]));
    const [dx, dy] = schub.get("a")!;
    expect(frei({ x: 20 + dx, y: 20 + dy, b: 6000, h: 6000 }, { ...mauer, x: -10010 })).toBe(true);
  });
});
