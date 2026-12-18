import { describe, expect, it } from "vitest";
import { dateiKachel, einrasten, gruppeLegen, istVorbereitetesBlatt, mitglieder, titelNeu, webKachel, type GruppeEl } from "./flaeche";

describe("Gruppen und Einrasten (0.8.9, A6)", () => {
  it("counts a tile wholly inside the frame as part of the group, never the group itself", () => {
    const kisten = new Map([
      ["G", { x: 0, y: 0, b: 400, h: 300 }],
      ["DRIN", { x: 20, y: 40, b: 100, h: 50 }],
      ["HALB", { x: 350, y: 40, b: 100, h: 50 }],
      ["WEG", { x: 500, y: 0, b: 10, h: 10 }],
    ]);
    expect(mitglieder("G", kisten)).toEqual(["DRIN"]);
    expect(mitglieder("FEHLT", kisten)).toEqual([]);
  });

  it("lays a frame with room for the title around the chosen tiles, or an empty one at the pointer", () => {
    expect(gruppeLegen("G", [{ x: 100, y: 100, b: 200, h: 100 }, { x: 400, y: 150, b: 105, h: 100 }])).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "gruppe", id: "G", titel: "Gruppe", x: 8, y: 6, b: 45, h: 21 },
    });
    expect(gruppeLegen("G", [], 123, 456)).toMatchObject({ element: { x: 12, y: 46, b: 40, h: 30 } });
  });

  it("renames a group in one line of at most 60 characters, nothing for blank or the same", () => {
    const g: GruppeEl = { art: "gruppe", id: "G", x: 0, y: 0, b: 1, h: 1 };
    expect(titelNeu(g, "  Optik \n Wellen ")).toEqual({ art: "brett_aendere", wer: "ich", id: "G", felder: { titel: "Optik Wellen" } });
    expect((titelNeu(g, "ä".repeat(80))!.felder as { titel: string }).titel).toHaveLength(60);
    expect(titelNeu(g, "  ")).toBeNull();
    expect(titelNeu(g, "Gruppe")).toBeNull();
    expect(titelNeu({ ...g, titel: "A" }, "A")).toBeNull();
  });

  it("lays notes, PDFs, whiteboards and web tiles at the pointer in whole units with harmonized sizes (#2451)", () => {
    expect(dateiKachel("pdf", "KENNUNG", 105, 49, "P")).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "pdf", id: "P", ziel: "KENNUNG", x: 11, y: 5, b: 56, h: 76 },
    });
    expect(dateiKachel("notiz", "K", 0, 0, "N")).toMatchObject({ element: { art: "notiz", b: 40, h: 28 } });
    expect(dateiKachel("brett", "B", 0, 0, "W")).toMatchObject({ element: { art: "brett", b: 40, h: 28 } });
    expect(webKachel("https://example.org", 0, 0, "U")).toMatchObject({ element: { art: "web", b: 40, h: 30 } });
  });

  it("snaps to the grid, to the edges of other tiles first, or not at all", () => {
    const k = { x: 0, y: 0, b: 100, h: 50 };
    const aus = { raster: false, objekte: false };
    expect(einrasten(k, 53, 17, [], aus)).toEqual([53, 17]);
    expect(einrasten(k, 53, 17, [], { ...aus, raster: true })).toEqual([40, 0]);
    // The right edge lands 4 px before the left edge of the other: it snaps there, y stays on the grid.
    const andere = [{ x: 157, y: 300, b: 50, h: 50 }];
    expect(einrasten(k, 53, 17, andere, { raster: true, objekte: true })).toEqual([57, 0]);
    expect(einrasten(k, 53, 17, andere, { raster: false, objekte: true })).toEqual([57, 17]);
  });

  it("AT1673: distinguishes prepared solution sheets from unprepared growing ones", () => {
    expect(istVorbereitetesBlatt({})).toBe(false);
    expect(istVorbereitetesBlatt({ ausschnitte: [] })).toBe(false);
    expect(istVorbereitetesBlatt({ aufgabe: "1" })).toBe(true);
    expect(istVorbereitetesBlatt({ angabe: "a) Berechne …" })).toBe(true);
    expect(istVorbereitetesBlatt({ ausschnitte: [{}] })).toBe(true);
    const verdeckt = { querySelector: (s: string) => (s === ".lb-verdeckt" ? ({} as Element) : null) } as unknown as ParentNode;
    const offen = { querySelector: () => null } as unknown as ParentNode;
    expect(istVorbereitetesBlatt({}, verdeckt)).toBe(true);
    expect(istVorbereitetesBlatt({}, offen)).toBe(false);
  });

  it("AT1673: once loaded, only lines with schicht or covered bars count as prepared", () => {
    const knoten = (...treffer: string[]) => ({ querySelector: (s: string) => (treffer.includes(s) ? ({} as Element) : null) }) as unknown as ParentNode;
    expect(istVorbereitetesBlatt({ aufgabe: "1", angabe: "a) Berechne …" }, knoten(".lb-titel"))).toBe(false);
    expect(istVorbereitetesBlatt({ aufgabe: "1" }, knoten(".lb-titel", "[data-schicht]"))).toBe(true);
    expect(istVorbereitetesBlatt({}, knoten(".lb-titel", "[data-schicht]"))).toBe(true);
  });
});
