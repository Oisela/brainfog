import { describe, expect, it } from "vitest";
import type { KantenStand } from "../../../typen/KantenStand";
import { FACH1, FACH2, knoten, stand } from "./testdaten";
import { sucheKnoten, verwandteNachbarn, waehleNeugierKnoten } from "./neugier";

function kante(von: string, nach: string, staerke = 0.5): KantenStand {
  return {
    von,
    nach,
    art: "folgt",
    staerke,
    gemeinsam: 1,
    seit: null,
    zuletzt: null,
    frische: "ruhig",
  };
}

describe("sucheKnoten", () => {
  const liste = [
    knoten("k1", { titel: "Wärmekapazität", aussage: "Energie je Temperaturänderung", fach: "F1", thema: "T11" }),
    knoten("k2", { titel: "Wärme", aussage: "Übertragene Energie", fach: "F1", thema: "T12" }),
    knoten("k3", { titel: "Debye-Modell", aussage: "Beschreibt Wärmekapazität bei tiefen Temperaturen", fach: "F1", thema: "T21" }),
    knoten("k4", { titel: "Stetigkeit", aussage: "Epsilon-Delta-Kriterium", fach: "F2", thema: null }),
  ];

  it("matches case- and accent-insensitively and ranks exact > prefix > statement", () => {
    const treffer = sucheKnoten(liste, "waerme", 8);
    expect(treffer).toEqual([]);

    const trefferUmlaut = sucheKnoten(liste, "warme", 8);
    expect(trefferUmlaut.map((k) => k.id)).toEqual(["k2", "k1", "k3"]);
  });

  it("matches topic and subject ids as well as resolved subject/topic names", () => {
    expect(sucheKnoten(liste, "T21", 8).map((k) => k.id)).toEqual(["k3"]);
    expect(sucheKnoten(liste, "analysis", 8, [FACH1, FACH2]).map((k) => k.id)).toEqual(["k4"]);
    expect(sucheKnoten(liste, "beugung", 8, [FACH1, FACH2]).map((k) => k.id)).toEqual(["k2"]);
  });

  it("respects limit and returns empty for blank query", () => {
    expect(sucheKnoten(liste, "   ", 8)).toEqual([]);
    expect(sucheKnoten(liste, "warme", 1).map((k) => k.id)).toEqual(["k2"]);
    expect(sucheKnoten(liste, "warme", 0)).toEqual([]);
  });
});

describe("waehleNeugierKnoten", () => {
  const kA = knoten("a", { titel: "Sitzt", beherrschung: "allein", stand: stand({ koennen: "sitzt" }) });
  const kB = knoten("b", { titel: "Wackelig", beherrschung: "mit_hilfe", stand: stand({ koennen: "wackelig" }) });
  const kC = knoten("c", { titel: "Hub", beherrschung: "allein", stand: stand({ koennen: "sitzt" }) });
  const kD = knoten("d", { titel: "Neu", beherrschung: "neu", stand: stand({ koennen: "kaum" }) });
  const kanten = [kante("c", "a"), kante("c", "b"), kante("c", "d"), kante("a", "c"), kante("b", "c")];

  it("returns null for empty list or single current node", () => {
    expect(waehleNeugierKnoten([], [], [], null)).toBeNull();
    expect(waehleNeugierKnoten([kA], [], [], "a")).toBeNull();
    expect(waehleNeugierKnoten([kA], [], [], null)?.id).toBe("a");
  });

  it("prefers unvisited interesting nodes (shaky / hubs) and never repeats current", () => {
    const erste = waehleNeugierKnoten([kA, kB, kC, kD], kanten, [], null, 0);
    expect(erste?.id).toBe("b");

    const zweite = waehleNeugierKnoten([kA, kB, kC, kD], kanten, ["b"], "b", 0);
    expect(zweite?.id).toBe("c");
    expect(zweite?.id).not.toBe("b");
  });

  it("resets cleanly when all other nodes were visited without repeating current", () => {
    const neu = waehleNeugierKnoten([kA, kB, kC], kanten, new Set(["a", "b", "c"]), "c", 0);
    expect(neu).not.toBeNull();
    expect(neu?.id).not.toBe("c");
    expect(neu?.id).toBe("b");
  });

  it("is deterministic for a given seed", () => {
    const r1 = waehleNeugierKnoten([kA, kB, kC, kD], kanten, [], null, 2);
    const r2 = waehleNeugierKnoten([kA, kB, kC, kD], kanten, [], null, 2);
    expect(r1?.id).toBe(r2?.id);
  });
});

describe("verwandteNachbarn", () => {
  const liste = [
    knoten("a", { titel: "Alpha" }),
    knoten("b", { titel: "Beta" }),
    knoten("c", { titel: "Gamma" }),
    knoten("d", { titel: "Delta" }),
  ];
  const kanten = [
    kante("a", "b", 0.3),
    kante("c", "a", 0.9),
    kante("a", "b", 0.8), // duplicate edge with higher strength
    kante("a", "missing", 1.0),
    kante("a", "a", 1.0),
  ];

  it("returns deduplicated incoming and outgoing neighbors sorted by strength and respects limit", () => {
    expect(verwandteNachbarn("a", liste, kanten, 6).map((k) => k.id)).toEqual(["c", "b"]);
    expect(verwandteNachbarn("a", liste, kanten, 1).map((k) => k.id)).toEqual(["c"]);
    expect(verwandteNachbarn("d", liste, kanten, 6)).toEqual([]);
  });
});
