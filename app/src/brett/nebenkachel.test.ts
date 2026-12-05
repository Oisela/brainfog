import { describe, expect, it } from "vitest";
import { nebenkacheln, tagKurz } from "./nebenkachel.platz";

describe("nebenkacheln", () => {
  it("takes number and question per tile from the log and ignores the rest", () => {
    const n = nebenkacheln([
      { art: "wb_block", kacheln: ["H"] },
      { art: "wb_nebenkachel", kachel: "N1", nummer: "2a", sorte: "frage", text: "Warum?" },
      { art: "wb_nebenkachel", kachel: "N2", nummer: "2b", sorte: "vertiefung" },
      { art: "wb_nebenkachel", nummer: "kaputt" },
    ]);
    expect(n).toEqual([
      { kachel: "N1", nummer: "2a", text: "Warum?" },
      { kachel: "N2", nummer: "2b", text: undefined },
    ]);
  });

  it("marks a fetched old tile with the day it was laid (KW9b)", () => {
    const n = nebenkacheln([
      { art: "wb_nebenkachel", kachel: "E1", nummer: "2a", sorte: "erinnerung", am: "2026-12-03" },
      { art: "wb_nebenkachel", kachel: "E2", nummer: "2b", sorte: "erinnerung" },
    ]);
    expect(n).toEqual([
      { kachel: "E1", nummer: "2a", text: undefined, erinnerung: { am: "3. 12." } },
      { kachel: "E2", nummer: "2b", text: undefined, erinnerung: { am: undefined } },
    ]);
    expect(tagKurz("2026-01-31")).toBe("31. 1.");
    expect(tagKurz("heute")).toBeUndefined();
    expect(tagKurz(undefined)).toBeUndefined();
  });
});
