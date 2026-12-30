import { describe, expect, it } from "vitest";
import paket from "../../package.json";
import { medienUrl, neuigkeitText, zielAuf } from "./logik";
import { NEUIGKEITEN, NEUIGKEIT_GRAFIKEN } from "./neuigkeiten";

// The real release texts: a typo in `ziel` would leave "Zeigen" silently dead.
describe("NEUIGKEITEN", () => {
  it("has entries for the version in package.json", () => {
    expect(NEUIGKEITEN[paket.version]?.length).toBeGreaterThan(0);
  });

  it("leads every ziel to a real place, validates optional art/grafik/medien, and never reuses an id", () => {
    const alle = Object.values(NEUIGKEITEN).flat();
    for (const n of alle) {
      if (n.ziel) expect(zielAuf(n.ziel), n.id).not.toBeNull();
      if (n.art !== undefined) expect(["feature", "bug"], n.id).toContain(n.art);
      if (n.grafik !== undefined) expect(NEUIGKEIT_GRAFIKEN, n.id).toContain(n.grafik);
      if (n.medien !== undefined) expect(medienUrl(n.medien), n.id).not.toBeNull();
    }
    expect(new Set(alle.map((n) => n.id)).size).toBe(alle.length);
  });

  it("provides English release-note texts for 0.8.88–0.8.90 and falls back to German when EN fields are absent", () => {
    for (const v of ["0.8.90", "0.8.89", "0.8.88"]) {
      const eintraege = NEUIGKEITEN[v];
      expect(eintraege?.length, v).toBeGreaterThan(0);
      for (const n of eintraege) {
        expect(n.titel_en, n.id).toBeTruthy();
        expect(n.satz_en, n.id).toBeTruthy();
        if (n.kurz) expect(n.kurz_en, n.id).toBeTruthy();
        if (n.probier) expect(n.probier_en, n.id).toBeTruthy();
        expect(neuigkeitText(n, "en").titel).toBe(n.titel_en);
        expect(neuigkeitText(n, "de").titel).toBe(n.titel);
      }
    }
    const nurDe = { id: "alt", titel: "Nur Deutsch", satz: "Beschreibung." };
    expect(neuigkeitText(nurDe, "en")).toEqual({
      titel: "Nur Deutsch",
      satz: "Beschreibung.",
      kurz: undefined,
      probier: undefined,
    });
  });
});
