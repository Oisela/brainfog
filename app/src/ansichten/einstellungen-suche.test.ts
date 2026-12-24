import { describe, expect, it } from "vitest";
import { einstellungenSuche } from "./Einstellungen";

describe("einstellungenSuche: Umlaute und ß", () => {
  it.each([
    ["schlussel", "verbindungen"],
    ["prufung", "lernen"],
    ["gerat", "darstellung"],
    ["gerat", "ueber"],
    ["fachworter", "tutor"],
    ["uber", "ueber"],
    ["prufstand", "werkstatt"],
    ["grosse", "darstellung"],
    ["schriftgrosse", "darstellung"],
  ])("finds %s without umlauts/ß on page %s", (begriff, erwartet) => {
    const { treffer } = einstellungenSuche("feedback", begriff, "de");
    expect(treffer.map((s) => s.id)).toContain(erwartet);
  });

  it("still matches with umlauts, ß, uppercase and surrounding spaces", () => {
    expect(einstellungenSuche("feedback", "  SCHLUSSEL ", "de").treffer.map((s) => s.id)).toContain("verbindungen");
    expect(einstellungenSuche("feedback", "Schriftgröße", "de").treffer.map((s) => s.id)).toContain("darstellung");
    expect(einstellungenSuche("feedback", "GRÖSSE", "de").treffer.map((s) => s.id)).toContain("darstellung");
    expect(einstellungenSuche("feedback", "ÜBER", "de").treffer.map((s) => s.id)).toContain("ueber");
  });

  it("returns no hits for an unknown normalized query", () => {
    const res = einstellungenSuche("darstellung", "unbekannterbegriff999", "de");
    expect(res.treffer).toEqual([]);
    expect(res.seiten).toEqual([]);
  });
});
