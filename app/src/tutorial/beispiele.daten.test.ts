import { describe, expect, it } from "vitest";
import {
  beispielDurchlauf,
  berechneG2Null,
  soGedachtText,
  type BeispielDurchlaufId,
} from "./beispiele.daten";

describe("beispiele.daten", () => {
  it("computes g^(2)(0) = 1 - 1/n accurately and clamps n to 1..8", () => {
    expect(berechneG2Null(1)).toEqual({ n: 1, g2: 0, bruch: "0", subPoisson: true });
    expect(berechneG2Null(2)).toEqual({ n: 2, g2: 0.5, bruch: "1/2", subPoisson: true });
    expect(berechneG2Null(4)).toEqual({ n: 4, g2: 0.75, bruch: "3/4", subPoisson: true });
    expect(berechneG2Null(8).bruch).toBe("7/8");
    expect(berechneG2Null(8).g2).toBeCloseTo(0.875, 6);
    expect(berechneG2Null(8).subPoisson).toBe(true);

    expect(berechneG2Null(0).n).toBe(1);
    expect(berechneG2Null(99).n).toBe(8);
  });

  it("provides 5 complete steps for both lektion and uebung in DE and EN", () => {
    const durchlaeufe: readonly BeispielDurchlaufId[] = ["lektion", "uebung"];
    for (const id of durchlaeufe) {
      for (const sprache of ["de", "en"] as const) {
        const d = beispielDurchlauf(id, sprache);
        expect(d.id).toBe(id);
        expect(d.titel.length).toBeGreaterThan(0);
        expect(d.untertitel.length).toBeGreaterThan(0);
        expect(d.schritte).toHaveLength(5);

        for (const s of d.schritte) {
          expect(s.id.length).toBeGreaterThan(0);
          expect(s.titel.length).toBeGreaterThan(0);
          expect(s.inhalt.length).toBeGreaterThan(0);
          expect(s.soGedachtDe.length).toBeGreaterThan(0);
          expect(s.soGedachtEn.length).toBeGreaterThan(0);
          expect(soGedachtText(s, sprache)).toBe(sprache === "en" ? s.soGedachtEn : s.soGedachtDe);
        }
      }
    }
  });

  it("includes expected interactive step kinds in lektion and uebung walkthroughs", () => {
    const lektion = beispielDurchlauf("lektion", "de");
    expect(lektion.schritte.map((s) => s.interaktion.art)).toEqual([
      "keine",
      "photonenzahl",
      "denkfrage",
      "nebenErklaerung",
      "keine",
    ]);

    const denkfrage = lektion.schritte[2].interaktion;
    expect(denkfrage.art).toBe("denkfrage");
    if (denkfrage.art === "denkfrage") {
      expect(denkfrage.optionen.filter((o) => o.korrekt)).toHaveLength(1);
    }

    const uebung = beispielDurchlauf("uebung", "de");
    expect(uebung.schritte.map((s) => s.interaktion.art)).toEqual([
      "keine",
      "notizfeld",
      "aufdecken",
      "hinweisStufen",
      "tutorDialog",
    ]);

    const aufdecken = uebung.schritte[2].interaktion;
    expect(aufdecken.art).toBe("aufdecken");
    if (aufdecken.art === "aufdecken") {
      expect(aufdecken.teile.map((t) => t.id)).toEqual(["1a", "1b"]);
    }
  });
});
