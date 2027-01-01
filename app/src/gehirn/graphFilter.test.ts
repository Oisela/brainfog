import { describe, expect, it } from "vitest";
import { berechneGraphStatistik, filtereGraphKnoten, zweiteGradNachbarn } from "./graphFilter";
import { knoten, stand } from "./testdaten";

function kante(von: string, nach: string) {
  return { von, nach };
}

describe("graphFilter", () => {
  const kA = knoten("a", { titel: "Alpha", stand: stand({ koennen: "sitzt" }) });
  const kB = knoten("b", { titel: "Beta", stand: stand({ koennen: "wackelig" }) });
  const kC = knoten("c", { titel: "Gamma", stand: stand({ koennen: "kaum" }) });
  const kD = knoten("d", { titel: "Delta", stand: stand({ koennen: "sitzt" }) });
  const kE = knoten("e", { titel: "Epsilon", stand: stand({ koennen: "wackelig" }) });
  const kO = knoten("o", { titel: "Waise", stand: stand({ koennen: "kaum" }) });

  // a has 3 edges (hub): a-b, a-c, a-d; b has 2: a-b, b-e; c has 2: a-c, c-e; d has 1: a-d; e has 2: b-e, c-e; o has 0 (isolated).
  const liste = [kA, kB, kC, kD, kE, kO];
  const kanten = [kante("a", "b"), kante("a", "c"), kante("a", "d"), kante("b", "e"), kante("c", "e")];

  it("computes total, edge, hub, isolated and proficiency counts accurately", () => {
    expect(berechneGraphStatistik(liste, kanten)).toEqual({
      gesamt: 6,
      kanten: 5,
      hubs: 1,
      isoliert: 1,
      nachKoennen: { kaum: 2, wackelig: 2, sitzt: 2 },
    });
  });

  it("ignores self-loops when counting degree for hubs and isolated nodes", () => {
    const stat = berechneGraphStatistik([kO], [kante("o", "o"), kante("o", "o"), kante("o", "o")]);
    expect(stat.hubs).toBe(0);
    expect(stat.isoliert).toBe(1);
  });

  it("counts unique neighbors so duplicate or bidirectional edges do not inflate hub status", () => {
    const doppel = [kante("a", "b"), kante("b", "a"), kante("a", "b"), kante("a", "c"), kante("c", "a")];
    const stat = berechneGraphStatistik([kA, kB, kC], doppel);
    expect(stat.hubs).toBe(0);
    expect(filtereGraphKnoten([kA, kB, kC], doppel, "hubs", "alle")).toEqual([]);
  });

  it("filters nodes deterministically by connectivity and proficiency", () => {
    expect(filtereGraphKnoten(liste, kanten, "alle", "alle").map((k) => k.id)).toEqual(["a", "b", "c", "d", "e", "o"]);
    expect(filtereGraphKnoten(liste, kanten, "hubs", "alle").map((k) => k.id)).toEqual(["a"]);
    expect(filtereGraphKnoten(liste, kanten, "isoliert", "alle").map((k) => k.id)).toEqual(["o"]);
    expect(filtereGraphKnoten(liste, kanten, "alle", "wackelig").map((k) => k.id)).toEqual(["b", "e"]);
    expect(filtereGraphKnoten(liste, kanten, "hubs", "sitzt").map((k) => k.id)).toEqual(["a"]);
    expect(filtereGraphKnoten(liste, kanten, "hubs", "kaum")).toEqual([]);
    expect(filtereGraphKnoten(liste, kanten, "isoliert", "kaum").map((k) => k.id)).toEqual(["o"]);
  });

  it("finds 2-hop neighbors sorted by shared direct neighbor count then title", () => {
    const kZ = knoten("z", { titel: "Zeta" });
    const kM = knoten("m", { titel: "My" });
    const mehrKnoten = [...liste, kZ, kM];
    // From a: direct = {b, c, d}.
    // e is reached via b and c -> 2 shared neighbors.
    // z is reached via d -> 1 shared neighbor.
    // m is reached via d -> 1 shared neighbor (alphabetically before Zeta).
    const mehrKanten = [...kanten, kante("d", "z"), kante("d", "m"), kante("b", "e")]; // duplicate b-e must not double-count

    const ergebnis = zweiteGradNachbarn("a", mehrKnoten, mehrKanten, 6);
    expect(ergebnis.map((x) => ({ id: x.knoten.id, gemeinsame: x.gemeinsame }))).toEqual([
      { id: "e", gemeinsame: 2 },
      { id: "m", gemeinsame: 1 },
      { id: "z", gemeinsame: 1 },
    ]);
  });

  it("excludes self, direct neighbors, unknown nodes, and respects limit", () => {
    const map = new Map(liste.map((k) => [k.id, k]));
    const mitUnbekannt = [...kanten, kante("b", "nicht-da")];
    expect(zweiteGradNachbarn("a", map, mitUnbekannt, 6).map((x) => x.knoten.id)).toEqual(["e"]);
    expect(zweiteGradNachbarn("a", map, mitUnbekannt, 0)).toEqual([]);
    expect(zweiteGradNachbarn("o", map, mitUnbekannt, 6)).toEqual([]);
    expect(zweiteGradNachbarn("b", map, mitUnbekannt, 1)).toHaveLength(1);
  });
});
