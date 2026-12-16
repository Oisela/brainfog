import type { Kiste } from "./geometrie";

/**
 * Where a dropped box gives way so it overlaps none of `andere` (all in world pixels): the extra shift
 * [dx, dy], [0, 0] when it is free. Tried ring by ring around the drop on a `schritt` raster, the nearest
 * free spot of the first ring that has one wins. Pure, so it can move to lern-core as it is (tutor, MCP
 * and app then place alike).
 * shortcut: ring by ring, not exact nearest (a corner of ring r can lose to an edge of ring r+1), fine for
 * a drop; exact search when the tutor places many tiles at once.
 */
export function ausweichen(k: Kiste, andere: readonly Kiste[], schritt = 10, abstand = 10, ringe = 120): [number, number] {
  const frei = (x: number, y: number) =>
    andere.every((a) => x + k.b + abstand <= a.x || a.x + a.b + abstand <= x || y + k.h + abstand <= a.y || a.y + a.h + abstand <= y);
  if (frei(k.x, k.y)) return [0, 0];
  for (let r = 1; r <= ringe; r++) {
    let best: [number, number] | null = null;
    for (let i = -r; i <= r; i++)
      for (const j of Math.abs(i) === r ? range(-r, r) : [-r, r]) {
        const [dx, dy] = [i * schritt, j * schritt];
        if (frei(k.x + dx, k.y + dy) && (!best || dx * dx + dy * dy < best[0] ** 2 + best[1] ** 2)) best = [dx, dy];
      }
    if (best) return best;
  }
  return [0, 0];
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
