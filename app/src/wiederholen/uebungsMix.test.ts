import { describe, expect, it } from "vitest";
import {
  ALLE_UEBUNGSFORMATE,
  bewerteSchritt,
  erzeugeUebungsMix,
  istSchweresFormat,
  naechstesFormat,
  zuruecksetzen,
  type UebungsFormat,
  type UebungsMixStand,
} from "./uebungsMix";

describe("uebungsMix", () => {
  it("classifies easy and hard exercise formats clearly", () => {
    expect(istSchweresFormat("auswahl")).toBe(false);
    expect(istSchweresFormat("zuordnen")).toBe(false);
    expect(istSchweresFormat("lueckentext")).toBe(true);
    expect(istSchweresFormat("offen")).toBe(true);
  });

  it("rotates fairly across all four formats on success without repeating hard formats", () => {
    let stand = erzeugeUebungsMix();
    const folge: UebungsFormat[] = [];

    for (let i = 0; i < 8; i++) {
      const format = naechstesFormat(stand, ALLE_UEBUNGSFORMATE);
      expect(format).not.toBeNull();
      folge.push(format!);
      stand = bewerteSchritt(stand, format!, true);
    }

    // Every 4-step window covers all four formats once.
    expect(new Set(folge.slice(0, 4))).toEqual(new Set(ALLE_UEBUNGSFORMATE));
    expect(new Set(folge.slice(4, 8))).toEqual(new Set(ALLE_UEBUNGSFORMATE));

    // Never two identical hard formats back-to-back.
    for (let i = 1; i < folge.length; i++) {
      if (istSchweresFormat(folge[i - 1])) {
        expect(folge[i]).not.toBe(folge[i - 1]);
      }
    }

    expect(stand.schritte).toBe(8);
    expect(stand.erfolgsSerie).toBe(8);
    expect(stand.rueckstufungAktiv).toBe(false);
  });

  it("is deterministic when called repeatedly with the same state", () => {
    const stand = erzeugeUebungsMix();
    const erst = naechstesFormat(stand, ALLE_UEBUNGSFORMATE);
    const zweit = naechstesFormat(stand, ALLE_UEBUNGSFORMATE);
    expect(erst).toBe(zweit);
  });

  it("never repeats the same hard format when only hard formats are available", () => {
    let stand = erzeugeUebungsMix();
    const schwer: readonly UebungsFormat[] = ["lueckentext", "offen"];
    const folge: UebungsFormat[] = [];

    for (let i = 0; i < 6; i++) {
      const format = naechstesFormat(stand, schwer);
      expect(format).not.toBeNull();
      folge.push(format!);
      stand = bewerteSchritt(stand, format!, true);
    }

    for (let i = 1; i < folge.length; i++) {
      expect(folge[i]).not.toBe(folge[i - 1]);
    }
    expect(new Set(folge)).toEqual(new Set(schwer));
  });

  it("skips the last hard format even if it sits at the front of the LRU order", () => {
    const stand: UebungsMixStand = {
      letztesFormat: "offen",
      reihenfolge: ["offen", "lueckentext", "auswahl", "zuordnen"],
      rueckstufungAktiv: false,
      erfolgsSerie: 1,
      schritte: 1,
    };

    expect(naechstesFormat(stand, ["offen", "lueckentext"])).toBe("lueckentext");
    expect(naechstesFormat(stand, ["offen", "auswahl"])).toBe("auswahl");
  });

  it("downgrades gently to an easy format after a mistake and recovers after success", () => {
    let stand = erzeugeUebungsMix();
    const f1 = naechstesFormat(stand)!;
    stand = bewerteSchritt(stand, f1, true);

    const f2 = naechstesFormat(stand)!;
    expect(istSchweresFormat(f2)).toBe(true);

    // Mistake triggers gentle downgrade to an easy format.
    stand = bewerteSchritt(stand, f2, false);
    expect(stand.rueckstufungAktiv).toBe(true);
    expect(stand.erfolgsSerie).toBe(0);

    const nachFehler = naechstesFormat(stand)!;
    expect(istSchweresFormat(nachFehler)).toBe(false);

    // Second mistake keeps downgrade active and rotates to the other easy format.
    stand = bewerteSchritt(stand, nachFehler, false);
    expect(stand.rueckstufungAktiv).toBe(true);
    const nachZweitemFehler = naechstesFormat(stand)!;
    expect(istSchweresFormat(nachZweitemFehler)).toBe(false);
    expect(nachZweitemFehler).not.toBe(nachFehler);

    // Confident success clears downgrade and resumes escalation / variety.
    stand = bewerteSchritt(stand, nachZweitemFehler, true);
    expect(stand.rueckstufungAktiv).toBe(false);
    expect(stand.erfolgsSerie).toBe(1);

    const nachErholung = naechstesFormat(stand)!;
    expect(istSchweresFormat(nachErholung)).toBe(true);
  });

  it("falls back cleanly when downgraded but no easy format is available", () => {
    let stand = erzeugeUebungsMix();
    stand = bewerteSchritt(stand, "offen", false);
    expect(stand.rueckstufungAktiv).toBe(true);

    // Only hard formats available: still avoids repeating "offen".
    expect(naechstesFormat(stand, ["offen", "lueckentext"])).toBe("lueckentext");
    // Only "offen" available: returns "offen" without crashing.
    expect(naechstesFormat(stand, ["offen"])).toBe("offen");
  });

  it("filters by available formats including subsets, single format, empty list, and duplicates", () => {
    let stand = erzeugeUebungsMix();

    // Empty availability -> null.
    expect(naechstesFormat(stand, [])).toBeNull();

    // Single format -> always returns that format.
    expect(naechstesFormat(stand, ["offen"])).toBe("offen");
    stand = bewerteSchritt(stand, "offen", true);
    expect(naechstesFormat(stand, ["offen"])).toBe("offen");

    // Subset with duplicates -> deduplicated, rotates cleanly.
    const teilmenge: readonly UebungsFormat[] = ["auswahl", "auswahl", "offen", "offen"];
    const a = naechstesFormat(stand, teilmenge);
    expect(a).toBe("auswahl");
    stand = bewerteSchritt(stand, a!, true);

    const b = naechstesFormat(stand, teilmenge);
    expect(b).toBe("offen");
  });

  it("resets cleanly and keeps previous states immutable", () => {
    const start = erzeugeUebungsMix();
    const startKopie = { ...start, reihenfolge: [...start.reihenfolge] };

    const f1 = naechstesFormat(start)!;
    const s1 = bewerteSchritt(start, f1, false);
    const s2 = bewerteSchritt(s1, "zuordnen", true);

    // Earlier states were not mutated.
    expect(start).toEqual(startKopie);
    expect(s1.schritte).toBe(1);
    expect(s1.rueckstufungAktiv).toBe(true);
    expect(s2.schritte).toBe(2);

    // Reset restores initial state and sequence.
    const neu = zuruecksetzen();
    expect(neu).toEqual(startKopie);
    expect(naechstesFormat(neu)).toBe(f1);
  });
});
