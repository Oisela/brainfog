import { describe, expect, it } from "vitest";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import { skizzeVon, zeichnungVon } from "./geometrie";

const pfad = (id: string, x: number, y: number, b: number, h: number): BrettLiegend => ({
  art: "pfad",
  id,
  wer: "tutor",
  d: "M0 0L10 10",
  x,
  y,
  b,
  h,
});

const kasten = (id: string, x: number, y: number, b: number, h: number): BrettLiegend => ({
  art: "kasten",
  id,
  wer: "tutor",
  x,
  y,
  b,
  h,
});

const bild = (id: string, x: number, y: number, b: number, h: number): BrettLiegend => ({
  art: "bild",
  id,
  wer: "tutor",
  pfad: "anhang/bild.svg",
  x,
  y,
  b,
  h,
});

const text = (id: string, x: number, y: number): BrettLiegend => ({
  art: "text",
  id,
  wer: "tutor",
  text: id,
  x,
  y,
});

const pfeil = (id: string, von: [number, number], nach: [number, number]): BrettLiegend => ({
  art: "pfeil",
  id,
  wer: "tutor",
  von,
  nach,
});

const strich = (id: string): BrettLiegend => ({
  art: "strich",
  id,
  wer: "ich",
  punkte: [
    [0, 0],
    [1, 1],
  ],
});

describe("zeichnungVon", () => {
  it("returns undefined for empty/missing lists and strokes without coordinates", () => {
    const p = pfad("p1", 0, 0, 10, 10);
    const s = strich("s1");
    expect(zeichnungVon(text("t1", 5, 5), undefined)).toBeUndefined();
    expect(zeichnungVon(text("t1", 5, 5), [])).toBeUndefined();
    expect(zeichnungVon(s, [p, s])).toBeUndefined();
    expect(zeichnungVon(s, [p, s], true)).toBeUndefined();
  });

  it("respects element order when vorher is true, and ignores it when false", () => {
    const before = text("t-before", 5, 5);
    const drawing = pfad("p1", 0, 0, 10, 10);
    const after = text("t-after", 5, 5);
    const elemente = [before, drawing, after];

    expect(zeichnungVon(before, elemente, false)).toBe(drawing);
    expect(zeichnungVon(before, elemente, true)).toBeUndefined();
    expect(zeichnungVon(after, elemente, false)).toBe(drawing);
    expect(zeichnungVon(after, elemente, true)).toBe(drawing);
  });

  it("searches the full array when el.id is not present even if vorher is true", () => {
    const drawing = pfad("p1", 0, 0, 10, 10);
    const external = text("not-in-list", 5, 5);
    expect(zeichnungVon(external, [drawing], false)).toBe(drawing);
    expect(zeichnungVon(external, [drawing], true)).toBe(drawing);
  });

  it("matches all drawing kinds (pfad, kasten, bild) with exact margin bounds and arrows", () => {
    const p = pfad("p1", 0, 0, 10, 10);
    const k = kasten("k1", 30, 0, 10, 10);
    const b = bild("b1", 60, 0, 10, 10);
    const elemente = [p, k, b];

    // Right margin +1.5, top margin -0.5, bottom exact z.y + z.h, left exact z.x.
    expect(zeichnungVon(text("in-right", 11.5, 5), elemente)).toBe(p);
    expect(zeichnungVon(text("out-right", 11.51, 5), elemente)).toBeUndefined();
    expect(zeichnungVon(text("in-top", 5, -0.5), elemente)).toBe(p);
    expect(zeichnungVon(text("out-top", 5, -0.51), elemente)).toBeUndefined();
    expect(zeichnungVon(text("in-left", 0, 10), elemente)).toBe(p);
    expect(zeichnungVon(text("out-left", -0.01, 5), elemente)).toBeUndefined();
    expect(zeichnungVon(text("out-bottom", 5, 10.01), elemente)).toBeUndefined();

    expect(zeichnungVon(text("on-kasten", 35, 5), elemente)).toBe(k);
    expect(zeichnungVon(text("on-bild", 65, 5), elemente)).toBe(b);
    expect(zeichnungVon(pfeil("arr", [75, 15], [65, 5]), elemente)).toBe(b);
  });

  it("returns the first matching drawing in log order and never the element itself", () => {
    const d1 = kasten("d1", 0, 0, 20, 20);
    const d2 = pfad("d2", 2, 2, 16, 16);
    const t = text("t1", 5, 5);
    const elemente = [d1, d2, t];

    expect(zeichnungVon(d1, elemente, false)).toBeUndefined();
    expect(zeichnungVon(d2, elemente, true)).toBe(d1);
    expect(zeichnungVon(t, elemente, true)).toBe(d1);
  });
});

describe("skizzeVon", () => {
  it("returns an empty map for empty lists or stroke-only boards", () => {
    expect(skizzeVon([])).toEqual(new Map());
    expect(skizzeVon([strich("s1"), strich("s2"), text("t1", 5, 5)])).toEqual(new Map());
  });

  it("resolves direct, overlapping, and transitively nested attachments to the root drawing", () => {
    const before = text("t-before", 5, 5);
    const root = kasten("k1", 0, 0, 20, 20);
    const mid = pfad("p1", 10, 10, 20, 20); // starts inside k1, extends past k1
    const leafDrawing = bild("b1", 25, 25, 10, 10); // inside p1, outside k1
    const leafText = text("t-leaf", 28, 28); // inside b1, outside p1 and k1
    const arr = pfeil("a1", [32, 32], [40, 40]); // min point (32, 32) inside b1
    const overlap = pfad("p2", 0, 0, 20, 20); // overlaps k1
    const onBoth = text("t-both", 5, 5); // matches k1 first
    const free = text("t-free", 200, 200);
    const s = strich("s1");

    const elemente: BrettLiegend[] = [before, root, mid, leafDrawing, leafText, arr, overlap, onBoth, free, s];
    expect(skizzeVon(elemente)).toEqual(
      new Map([
        ["p1", "k1"],
        ["b1", "k1"],
        ["t-leaf", "k1"],
        ["a1", "k1"],
        ["p2", "k1"],
        ["t-both", "k1"],
      ]),
    );
  });

  it("handles stroke-heavy whiteboards (3,000 strokes + 50 tiles + 10 paths) accurately and quickly", () => {
    const elemente: BrettLiegend[] = [];
    const expected = new Map<string, string>();

    for (let i = 0; i < 1500; i++) elemente.push(strich(`s-pre-${i}`));

    for (let i = 0; i < 10; i++) {
      elemente.push(pfad(`p-${i}`, i * 100, 0, 40, 40));
    }

    for (let i = 0; i < 50; i++) {
      const id = `t-${i}`;
      if (i < 30) {
        const pIdx = i % 10;
        elemente.push(text(id, pIdx * 100 + 10, 10));
        expected.set(id, `p-${pIdx}`);
      } else {
        elemente.push(text(id, 5000 + i * 20, 500));
      }
    }

    for (let i = 0; i < 1500; i++) elemente.push(strich(`s-post-${i}`));

    const t0 = performance.now();
    const result = skizzeVon(elemente);
    const elapsedMs = performance.now() - t0;

    expect(result).toEqual(expected);
    expect(elapsedMs).toBeLessThan(200);
  });
});
