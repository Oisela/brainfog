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

  // Try direct edge-snapped shifts past every blocking box first (O(n), works at any tile size).
  let direkt: [number, number] | null = null;
  const pruefe = (dx: number, dy: number) => {
    if (!frei(k.x + dx, k.y + dy)) return;
    if (!direkt || dx * dx + dy * dy < direkt[0] ** 2 + direkt[1] ** 2) direkt = [dx, dy];
  };
  for (const a of andere) {
    if (k.x + k.b + abstand <= a.x || a.x + a.b + abstand <= k.x || k.y + k.h + abstand <= a.y || a.y + a.h + abstand <= k.y) continue;
    pruefe(Math.floor((a.x - k.b - abstand - k.x) / schritt) * schritt, 0);
    pruefe(Math.ceil((a.x + a.b + abstand - k.x) / schritt) * schritt, 0);
    pruefe(0, Math.floor((a.y - k.h - abstand - k.y) / schritt) * schritt);
    pruefe(0, Math.ceil((a.y + a.h + abstand - k.y) / schritt) * schritt);
  }
  if (direkt) return direkt;

  for (let r = 1; r <= ringe; r++) {
    let best: [number, number] | null = null;
    for (let i = -r; i <= r; i++) {
      const voll = Math.abs(i) === r;
      for (let j = -r; j <= r; j += voll ? 1 : 2 * r) {
        const dx = i * schritt;
        const dy = j * schritt;
        if (frei(k.x + dx, k.y + dy) && (!best || dx * dx + dy * dy < best[0] ** 2 + best[1] ** 2)) best = [dx, dy];
      }
    }
    if (best) return best;
  }
  return [0, 0];
}

/**
 * Room for the fixed box `fest`: the shift of each of `teile` that lies in it, to its nearest free spot
 * (all in world pixels); without one it goes left of everything. The others stay where they are.
 */
export function platzMachen(fest: Kiste, teile: ReadonlyMap<string, Kiste>, schritt = 10): Map<string, [number, number]> {
  const liegt = new Map(teile);
  const schub = new Map<string, [number, number]>();
  for (const [id, k] of teile) {
    if (!ausweichen(k, [fest], schritt).some(Boolean)) continue;
    const andere = [fest, ...[...liegt].flatMap(([x, o]) => (x === id ? [] : [o]))];
    let [dx, dy] = ausweichen(k, andere, schritt);
    if (!dx && !dy) dx = Math.floor((Math.min(...andere.map((a) => a.x)) - schritt - k.b - k.x) / schritt) * schritt;
    schub.set(id, [dx, dy]);
    liegt.set(id, { ...k, x: k.x + dx, y: k.y + dy });
  }
  return schub;
}
