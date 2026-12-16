import { describe, expect, it } from "vitest";
import { ausweichen } from "./ausweichen";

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
});
