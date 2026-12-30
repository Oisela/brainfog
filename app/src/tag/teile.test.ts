import { describe, expect, it } from "vitest";
import type { FachZeile } from "../api";
import { fachVon, restText, wochenText } from "./teile";

describe("restText", () => {
  it("rounds to half days and stays calm", () => {
    expect([0, 0.1, 0.5, 1, 1.5, 2, 2.4].map(restText)).toEqual([
      "im Plan",
      "im Plan",
      "½ Tag offen",
      "1 Tag offen",
      "1½ Tage offen",
      "2 Tage offen",
      "2½ Tage offen",
    ]);
  });
});

describe("wochenText", () => {
  it("names the month once, twice across a month end", () => {
    expect(wochenText("2026-12-07")).toBe("7. – 13. 12.");
    expect(wochenText("2026-12-28")).toBe("28. 12. – 3. 1.");
  });

  it("formats English week ranges when sprache is en (EN-07)", () => {
    expect(wochenText("2026-12-07", "en")).toBe("Dec 7 – 13");
    expect(wochenText("2026-12-28", "en")).toBe("Dec 28 – Jan 3");
  });
});

describe("fachVon", () => {
  it("takes the chosen colour, else the one by position (0.8.20, S4)", () => {
    const f = (id: string, farbe?: string): FachZeile => ({ id, titel: id, kurz: null, datum: null, tage_bis: null, themen: [], ...(farbe ? { farbe } : {}) });
    const faecher = [f("T3"), f("T4", "#3a6ea5")];
    expect(fachVon(faecher, "T3")?.farbe).toBe("var(--x1)");
    expect(fachVon(faecher, "T4")?.farbe).toBe("#3a6ea5");
  });
});
