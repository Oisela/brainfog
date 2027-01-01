import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { KantenStand } from "../../../typen/KantenStand";
import type { Koennen } from "../../../typen/Koennen";

export type VernetzungFilter = "alle" | "hubs" | "isoliert";
export type KoennenFilter = "alle" | Koennen;

export const HUB_SCHWELLE = 3;

type KantenLink = Pick<KantenStand, "von" | "nach">;

export interface GraphStatistik {
  gesamt: number;
  kanten: number;
  hubs: number;
  isoliert: number;
  nachKoennen: Record<Koennen, number>;
}

export interface ZweiterGradNachbar {
  knoten: GehirnKnoten;
  gemeinsame: number;
}

/** Counts incoming + outgoing edges per node, ignoring self-loops. */
function knotenGrad(kanten: readonly KantenLink[]): Map<string, number> {
  const grad = new Map<string, number>();
  for (const e of kanten) {
    if (e.von === e.nach) continue;
    grad.set(e.von, (grad.get(e.von) ?? 0) + 1);
    grad.set(e.nach, (grad.get(e.nach) ?? 0) + 1);
  }
  return grad;
}

/**
 * Computes Second-Brain graph summary counts over the given nodes and edges:
 * total nodes, edges, hubs (>= 3 connections), isolated orphan nodes (0 connections),
 * and counts by proficiency (`kaum`, `wackelig`, `sitzt`).
 */
export function berechneGraphStatistik(
  knoten: readonly GehirnKnoten[],
  kanten: readonly KantenLink[],
): GraphStatistik {
  const grad = knotenGrad(kanten);
  const nachKoennen: Record<Koennen, number> = { kaum: 0, wackelig: 0, sitzt: 0 };
  let hubs = 0;
  let isoliert = 0;

  for (const k of knoten) {
    const g = grad.get(k.id) ?? 0;
    if (g >= HUB_SCHWELLE) hubs += 1;
    else if (g === 0) isoliert += 1;
    nachKoennen[k.stand.koennen] += 1;
  }

  return {
    gesamt: knoten.length,
    kanten: kanten.length,
    hubs,
    isoliert,
    nachKoennen,
  };
}

/**
 * Deterministically filters graph nodes by connectivity (all / hubs / isolated)
 * and proficiency (all / kaum / wackelig / sitzt), preserving input order.
 */
export function filtereGraphKnoten(
  knoten: readonly GehirnKnoten[],
  kanten: readonly KantenLink[],
  vernetzung: VernetzungFilter,
  koennen: KoennenFilter,
): GehirnKnoten[] {
  if (vernetzung === "alle" && koennen === "alle") return knoten.slice();
  const grad = vernetzung === "alle" ? null : knotenGrad(kanten);
  return knoten.filter((k) => {
    if (grad) {
      const g = grad.get(k.id) ?? 0;
      if (vernetzung === "hubs" && g < HUB_SCHWELLE) return false;
      if (vernetzung === "isoliert" && g !== 0) return false;
    }
    if (koennen !== "alle" && k.stand.koennen !== koennen) return false;
    return true;
  });
}

/**
 * Computes 2-hop neighbors: nodes reachable via at least one shared direct neighbor,
 * excluding `knotenId` itself and its direct 1-hop neighbors.
 * Sorted by shared direct neighbor count descending, then title, then id.
 */
export function zweiteGradNachbarn(
  knotenId: string,
  alleKnoten: readonly GehirnKnoten[] | ReadonlyMap<string, GehirnKnoten>,
  kanten: readonly KantenLink[],
  limit = 6,
): ZweiterGradNachbar[] {
  if (!knotenId || limit <= 0 || kanten.length === 0) return [];

  const map: ReadonlyMap<string, GehirnKnoten> = Array.isArray(alleKnoten)
    ? new Map(alleKnoten.map((k) => [k.id, k]))
    : (alleKnoten as ReadonlyMap<string, GehirnKnoten>);

  const adj = new Map<string, Set<string>>();
  for (const e of kanten) {
    if (e.von === e.nach) continue;
    let a = adj.get(e.von);
    if (!a) {
      a = new Set();
      adj.set(e.von, a);
    }
    a.add(e.nach);
    let b = adj.get(e.nach);
    if (!b) {
      b = new Set();
      adj.set(e.nach, b);
    }
    b.add(e.von);
  }

  const direkt = adj.get(knotenId);
  if (!direkt || direkt.size === 0) return [];

  const zaehler = new Map<string, number>();
  for (const mittler of direkt) {
    const weiter = adj.get(mittler);
    if (!weiter) continue;
    for (const ziel of weiter) {
      if (ziel === knotenId || direkt.has(ziel) || !map.has(ziel)) continue;
      zaehler.set(ziel, (zaehler.get(ziel) ?? 0) + 1);
    }
  }

  return [...zaehler.entries()]
    .map(([id, gemeinsame]) => ({ knoten: map.get(id)!, gemeinsame }))
    .sort(
      (a, b) =>
        b.gemeinsame - a.gemeinsame ||
        a.knoten.titel.localeCompare(b.knoten.titel) ||
        a.knoten.id.localeCompare(b.knoten.id),
    )
    .slice(0, limit);
}
