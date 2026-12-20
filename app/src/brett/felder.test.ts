import { describe, expect, it } from "vitest";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import { feldVon, signal } from "./felder";

const text = (id: string, schritt: number | undefined, t = "kurz", wer: "tutor" | "ich" = "tutor"): BrettLiegend =>
  ({ art: "text", id, wer, schritt, x: 0, y: 0, text: t }) as BrettLiegend;

describe("Felder (0.8.55, D2)", () => {
  it("reads the field of a box title, so the tutor can point at „Feld B“", () => {
    expect(feldVon("Feld B: Skizze & Wirkmodell")).toBe("B");
    expect(feldVon("feld d")).toBe("D");
    expect(feldVon("Feldlinien")).toBeUndefined();
    expect(feldVon("Feld E")).toBeUndefined();
    expect(feldVon(undefined)).toBeUndefined();
  });
});

describe("Signalling: das Neueste hervorheben", () => {
  it("marks the newest step's tutor elements active", () => {
    expect(signal([text("a", 1), text("b", 2), text("c", 3), text("d", 3)])).toEqual(["c", "d"]);
  });

  it("highlights at most the last two of a step that laid more (segmenting)", () => {
    expect(signal([text("a", 1), text("b", 1), text("c", 1)])).toEqual(["b", "c"]);
  });

  it("follows the tutor's gaze when there is one", () => {
    expect(signal([text("a", 1), text("b", 2)], { id: "a" })).toEqual(["a"]);
  });

  it("leaves the learner's own writing and boards without steps alone", () => {
    expect(signal([text("a", undefined), text("b", undefined)])).toEqual([]);
    expect(signal([text("a", 1), text("m", 1, "meins", "ich"), text("b", 2)])).toEqual(["b"]);
  });

  it("follows the gaze to a block tile, which has no step, and not to an old step", () => {
    expect(signal([text("a", 1), text("k1", undefined), text("k2", undefined)], { id: "k2", mit: ["k1"] })).toEqual(["k1", "k2"]);
  });
});
