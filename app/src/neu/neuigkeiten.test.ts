import { describe, expect, it } from "vitest";
import paket from "../../package.json";
import { medienUrl, zielAuf } from "./logik";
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
});
