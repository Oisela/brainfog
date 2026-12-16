import { describe, expect, it } from "vitest";
import { coachStellen } from "./CoachUeberall";

describe("coachStellen (fake coach)", () => {
  it("marks known misspellings, doubled words and a space before a comma, in order", () => {
    const s = coachStellen("Das Feld ist gleichmässig gleichmässig , sagt er.");
    expect(s.map((x) => x.art)).toEqual(["falsch", "falsch", "zeichen"]);
    expect(s[0].von).toBe(13);
  });
  it("leaves clean text alone", () => {
    expect(coachStellen("Der Fluss hängt nur von der Ladung innen ab.")).toEqual([]);
  });
});
