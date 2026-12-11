import { describe, expect, it } from "vitest";
import { BEFEHLE, treffer } from "./befehle";

const namen = (eingabe: string) => treffer(eingabe).map((b) => b.name);

describe("slash commands", () => {
  it("a bare slash lists every command, in the order of the table", () => {
    expect(namen("/")).toEqual(BEFEHLE.map((b) => b.name));
  });

  it("typing filters by the start of the name, umlauts typed plain included", () => {
    expect(namen("/ue")).toEqual(["/üben"]);
    expect(namen("/üb")).toEqual(["/üben"]);
    expect(namen("/oeff")).toEqual(["/öffnen"]);
    expect(namen("/ERK")).toEqual(["/erklären"]);
    expect(namen("/n")).toEqual(["/notizen", "/neu"]);
    expect(namen("/sitzung-ue")).toEqual(["/sitzung-üben"]);
    expect(namen("/hilfe")).toEqual(["/hilfe-tasten", "/hilfe-wiederholen", "/hilfe-abgabe"]);
  });

  it("is quiet for a question, a space or no match", () => {
    expect(namen("Was ist /n?")).toEqual([]);
    expect(namen("/üben Optik")).toEqual([]);
    expect(namen("/xyz")).toEqual([]);
    expect(namen("")).toEqual([]);
  });

  it("has unique names and every listed command has a working handling (#1725)", () => {
    expect(new Set(BEFEHLE.map((b) => b.name)).size).toBe(BEFEHLE.length);
    expect(BEFEHLE.every((b) => b.handlung !== null)).toBe(true);
    for (const alt of ["/vorrechnen", "/tafel", "/unterlage"]) {
      expect(BEFEHLE.map((b) => b.name)).not.toContain(alt);
    }
  });
});
