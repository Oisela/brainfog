import { describe, expect, it } from "vitest";
import { nebenkacheln } from "./nebenkachel.platz";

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
});
