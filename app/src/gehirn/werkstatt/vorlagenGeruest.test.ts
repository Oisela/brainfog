import { describe, expect, it } from "vitest";
import { FAECHER_THEMEN, INITIAL_BAUSTEINE, VORLAGEN_KATALOG, assembleCortexBriefing } from "./daten";
import { GERUEST_ALLGEMEIN, VORLAGEN_GERUEST, geruestAlsText, geruestFuer } from "./vorlagenGeruest";

describe("explanation scaffold per template", () => {
  it("has its own scaffold for every template of the catalog", () => {
    for (const vorlage of VORLAGEN_KATALOG) {
      expect(VORLAGEN_GERUEST[vorlage.key], vorlage.key).toBeDefined();
    }
    expect(Object.keys(VORLAGEN_GERUEST).sort()).toEqual(VORLAGEN_KATALOG.map((v) => v.key).sort());
  });

  it("gives every scaffold 4 to 5 filled steps, a must-keep step and a check question", () => {
    for (const [key, geruest] of Object.entries(VORLAGEN_GERUEST)) {
      expect(geruest.schritte.length, key).toBeGreaterThanOrEqual(4);
      expect(geruest.schritte.length, key).toBeLessThanOrEqual(5);
      for (const schritt of geruest.schritte) {
        expect(schritt.wo.trim().length, key).toBeGreaterThan(2);
        expect(schritt.tun.trim().length, key).toBeGreaterThan(10);
      }
      expect(geruest.nieUeberspringen.trim().length, key).toBeGreaterThan(10);
      expect(geruest.kontrollfrage.trim().endsWith("?"), key).toBe(true);
    }
  });

  it("asks the learner before it shows: step 2 is never a plain statement", () => {
    for (const [key, geruest] of Object.entries(VORLAGEN_GERUEST)) {
      expect(geruest.schritte[1].tun, key).toMatch(/\?|lassen/);
    }
  });

  it("falls back to the general scaffold for templates added later", () => {
    expect(geruestFuer("neu-vom-admin")).toBe(GERUEST_ALLGEMEIN);
    expect(geruestFuer("strahlengang")).toBe(VORLAGEN_GERUEST.strahlengang);
  });

  it("writes the scaffold as numbered lines for the briefing", () => {
    const text = geruestAlsText("strahlengang").split("\n");
    expect(text[0]).toBe("ERKLÄR-ABLAUF ZU strahlengang (feste Reihenfolge, nichts auslassen):");
    expect(text[1]).toMatch(/^1\. \[Optische Achse, Linse, Brennpunkte\] /);
    expect(text).toHaveLength(VORLAGEN_GERUEST.strahlengang.schritte.length + 3);
    expect(text.at(-2)).toMatch(/^Nie überspringen: /);
    expect(text.at(-1)).toMatch(/^Kontrollfrage: .+\?$/);
  });

  it("counts the scaffold of the best template in the briefing budget", () => {
    const thema = FAECHER_THEMEN[0];
    const briefing = assembleCortexBriefing(
      { themaId: thema.id, modus: "lektion", modell: "claude-opus", wunsch: "Brewster-Winkel an der Grenzfläche" },
      INITIAL_BAUSTEINE,
      VORLAGEN_KATALOG,
      FAECHER_THEMEN,
    );
    const ohneGeruest = Math.round(
      briefing.top3.map((r) => `${r.vorlage.key} ${r.vorlage.titel} ${r.vorlage.kopplung}`).join(" ").length / 4,
    );
    expect(briefing.tokens.top3Index).toBeGreaterThan(ohneGeruest);
    expect(briefing.tokens.gesamt).toBeLessThan(3000);
  });
});
