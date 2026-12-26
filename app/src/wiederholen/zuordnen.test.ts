import { describe, expect, it } from "vitest";
import {
  behalteNurRichtige,
  findeLinksZuRechts,
  loeseLinks,
  loeseRechts,
  mischeRechts,
  verknuepfe,
  werteAus,
  type ZuordnenPaar,
  type Zuordnungen,
} from "./zuordnen";

const PAARE: ZuordnenPaar[] = [
  { id: "kraft", links: "Kraft", rechts: "F = m · a" },
  { id: "arbeit", links: "Arbeit", rechts: "W = F · s" },
  { id: "leistung", links: "Leistung", rechts: "P = W / t" },
  { id: "impuls", links: "Impuls", rechts: "p = m · v" },
];

describe("mischeRechts", () => {
  it("handles 0 and 1 pair without returning the input reference", () => {
    const leer: ZuordnenPaar[] = [];
    const leerErgebnis = mischeRechts(leer, { seed: 3 });
    expect(leerErgebnis).toEqual([]);
    expect(leerErgebnis).not.toBe(leer);

    const eins = PAARE.slice(0, 1);
    const einsErgebnis = mischeRechts(eins, { seed: 3 });
    expect(einsErgebnis).toEqual(eins);
    expect(einsErgebnis).not.toBe(eins);
  });

  it("shuffles deterministically without mutating input and never returns identity for >= 2 pairs", () => {
    const kopie = [...PAARE];
    const standardA = mischeRechts(PAARE).map((p) => p.id);
    const standardB = mischeRechts(PAARE).map((p) => p.id);
    expect(standardA).toEqual(standardB);
    expect(PAARE).toEqual(kopie);

    // Falsy seeds (0 and "") are valid explicit seeds (nullish coalescing, not ||).
    expect(mischeRechts(PAARE, { seed: 0 })).toEqual(mischeRechts(PAARE, { seed: 0 }));
    expect(mischeRechts(PAARE, { seed: "" })).toEqual(mischeRechts(PAARE, { seed: "" }));

    for (const anzahl of [2, 3, 4]) {
      const quelle = PAARE.slice(0, anzahl);
      const urspruenglich = quelle.map((p) => p.id);
      for (let seed = 0; seed < 50; seed++) {
        const ergebnis = mischeRechts(quelle, { seed }).map((p) => p.id);
        expect(ergebnis).not.toEqual(urspruenglich);
        expect([...ergebnis].sort()).toEqual([...urspruenglich].sort());
      }
    }
  });

  it("applies explicit rechtsReihenfolge with duplicates, unknown IDs, and missing remainder", () => {
    const geordnet = mischeRechts(PAARE, {
      seed: 99,
      rechtsReihenfolge: ["impuls", "unbekannt", "impuls", "arbeit", "fehlt"],
    });
    expect(geordnet.map((p) => p.id)).toEqual(["impuls", "arbeit", "kraft", "leistung"]);

    const nurUnbekannt = mischeRechts(PAARE, { rechtsReihenfolge: ["x", "y"] });
    expect(nurUnbekannt.map((p) => p.id)).toEqual(PAARE.map((p) => p.id));

    // Empty explicit order falls back to seeded shuffling.
    const fallback = mischeRechts(PAARE, { seed: 5, rechtsReihenfolge: [] });
    expect(fallback).toEqual(mischeRechts(PAARE, { seed: 5 }));
  });
});

describe("verknuepfe, loeseLinks, loeseRechts, findeLinksZuRechts", () => {
  it("enforces strict 1:1 pairing on both sides without mutating input", () => {
    const start: Zuordnungen = {};
    const s1 = verknuepfe(start, "kraft", "arbeit");
    expect(start).toEqual({});
    expect(s1).toEqual({ kraft: "arbeit" });

    const s2 = verknuepfe(s1, "leistung", "impuls");
    expect(s2).toEqual({ kraft: "arbeit", leistung: "impuls" });

    // Re-linking kraft -> impuls releases both kraft's old right and impuls's old left.
    const s3 = verknuepfe(s2, "kraft", "impuls");
    expect(s3).toEqual({ kraft: "impuls" });
    expect(findeLinksZuRechts(s3, "arbeit")).toBeNull();
    expect(findeLinksZuRechts(s3, "impuls")).toBe("kraft");
    expect(s2).toEqual({ kraft: "arbeit", leistung: "impuls" });
  });

  it("removes links from the left and preserves reference when absent", () => {
    const stand: Zuordnungen = { kraft: "kraft", arbeit: "leistung" };
    expect(loeseLinks(stand, "impuls")).toBe(stand);

    const geloest = loeseLinks(stand, "kraft");
    expect(geloest).toEqual({ arbeit: "leistung" });
    expect(geloest).not.toBe(stand);
    expect(stand).toEqual({ kraft: "kraft", arbeit: "leistung" });
  });

  it("removes links from the right and preserves reference when absent", () => {
    const stand: Zuordnungen = { kraft: "kraft", arbeit: "leistung" };
    expect(loeseRechts(stand, "impuls")).toBe(stand);

    const geloest = loeseRechts(stand, "leistung");
    expect(geloest).toEqual({ kraft: "kraft" });
    expect(geloest).not.toBe(stand);
    expect(stand).toEqual({ kraft: "kraft", arbeit: "leistung" });

    // Even a corrupted state mapping two left IDs to one right ID is cleaned completely.
    const defekt: Zuordnungen = { kraft: "arbeit", leistung: "arbeit", impuls: "impuls" };
    expect(loeseRechts(defekt, "arbeit")).toEqual({ impuls: "impuls" });
  });

  it("finds the left ID paired with a right ID or returns null", () => {
    const stand: Zuordnungen = { kraft: "arbeit", leistung: "impuls" };
    expect(findeLinksZuRechts(stand, "arbeit")).toBe("kraft");
    expect(findeLinksZuRechts(stand, "impuls")).toBe("leistung");
    expect(findeLinksZuRechts(stand, "kraft")).toBeNull();
  });
});

describe("werteAus und behalteNurRichtige", () => {
  it("returns alleRichtig: false for an empty pair list", () => {
    expect(werteAus([], {}, 4)).toEqual({
      gesamt: 0,
      richtig: 0,
      falsch: 0,
      offen: 0,
      alleRichtig: false,
      versuch: 4,
      paare: [],
    });
    expect(behalteNurRichtige({})).toEqual({});
  });

  it("evaluates all-correct, mixed, and open states accurately", () => {
    const alleStand: Zuordnungen = {
      kraft: "kraft",
      arbeit: "arbeit",
      leistung: "leistung",
      impuls: "impuls",
    };
    const alle = werteAus(PAARE, alleStand, 1);
    expect(alle).toEqual({
      gesamt: 4,
      richtig: 4,
      falsch: 0,
      offen: 0,
      alleRichtig: true,
      versuch: 1,
      paare: [
        { paarId: "kraft", gewaehltRechtsId: "kraft", richtig: true },
        { paarId: "arbeit", gewaehltRechtsId: "arbeit", richtig: true },
        { paarId: "leistung", gewaehltRechtsId: "leistung", richtig: true },
        { paarId: "impuls", gewaehltRechtsId: "impuls", richtig: true },
      ],
    });
    expect(behalteNurRichtige(alleStand)).toEqual(alleStand);

    const gemischtStand: Zuordnungen = { kraft: "kraft", arbeit: "leistung", leistung: "arbeit" };
    const gemischt = werteAus(PAARE, gemischtStand, 2);
    expect(gemischt).toEqual({
      gesamt: 4,
      richtig: 1,
      falsch: 2,
      offen: 1,
      alleRichtig: false,
      versuch: 2,
      paare: [
        { paarId: "kraft", gewaehltRechtsId: "kraft", richtig: true },
        { paarId: "arbeit", gewaehltRechtsId: "leistung", richtig: false },
        { paarId: "leistung", gewaehltRechtsId: "arbeit", richtig: false },
        { paarId: "impuls", gewaehltRechtsId: null, richtig: false },
      ],
    });
    expect(behalteNurRichtige(gemischtStand)).toEqual({ kraft: "kraft" });
    expect(gemischtStand).toEqual({ kraft: "kraft", arbeit: "leistung", leistung: "arbeit" });

    const offen = werteAus(PAARE, {}, 1);
    expect(offen.richtig).toBe(0);
    expect(offen.falsch).toBe(0);
    expect(offen.offen).toBe(4);
    expect(offen.alleRichtig).toBe(false);
    expect(behalteNurRichtige({ arbeit: "leistung", leistung: "arbeit" })).toEqual({});
  });

  it("treats empty-string entries consistently as open", () => {
    const ergebnis = werteAus(PAARE, { kraft: "kraft", arbeit: "" }, 1);
    expect(ergebnis.richtig).toBe(1);
    expect(ergebnis.falsch).toBe(0);
    expect(ergebnis.offen).toBe(3);
    expect(ergebnis.paare[1]).toEqual({ paarId: "arbeit", gewaehltRechtsId: null, richtig: false });
  });
});
