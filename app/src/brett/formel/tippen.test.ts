import { describe, expect, it } from "vitest";
import { akte, bilder, dauer, einsetzBilder, MITTE, seitenTex, stuecke, zeilenAkte } from "./tippen";

// The Testfeld's own examples ("Umformen": 2x + 3 = 7).
const L = (s: string) => s.split(" ");

describe("akte", () => {
  it("goes to the end of each change, selects, deletes and types (Testfeld LIB.acts)", () => {
    expect(akte(L("2 x + 3"), L("2 x"))).toEqual([["move", 4], ["sel", 2], ["del"]]);
    expect(akte(L("7"), L("7 - 3"))).toEqual([["move", 1], ["type", ["-", "3"]]]);
    expect(akte(L("7 - 3"), L("4"))).toEqual([["move", 3], ["sel", 3], ["del"], ["type", ["4"]]]);
  });
  it("works side by side across the sign: a term goes over as delete left, type right", () => {
    const a = stuecke("2x + 3", "7"), b = stuecke("2x", "7 - 3");
    expect(a).toEqual(["2", "x", "+", "3", MITTE, "7"]);
    expect(zeilenAkte(a, b)).toEqual([["move", 4], ["sel", 2], ["del"], ["move", 4], ["type", ["-", "3"]]]);
  });
});

describe("bilder", () => {
  const a = stuecke("2x + 3", "7"), b = stuecke("2x", "7 - 3");
  it("ends on the new line, standing, without marks", () => {
    for (const stil of ["cursor", "blend"] as const) {
      const f = bilder(a, zeilenAkte(a, b), stil);
      expect(f[f.length - 1]).toEqual({ tok: b, caret: null, sel: null, weg: null, neu: [], ms: 0 });
    }
  });
  it("with the cursor: walks piece by piece, deletes one by one, types one by one", () => {
    const f = bilder(a, zeilenAkte(a, b), "cursor");
    expect(f.some((x) => x.caret !== null)).toBe(true);
    expect(f.filter((x) => x.sel).length).toBeGreaterThanOrEqual(2);
    expect(f.some((x) => x.neu.length === 1) && f.some((x) => x.neu.length === 2)).toBe(true);
  });
  it("fading: no cursor, what goes turns red at once, what comes comes at once", () => {
    const f = bilder(a, zeilenAkte(a, b), "blend");
    expect(f.every((x) => x.caret === null)).toBe(true);
    expect(f.filter((x) => x.weg).length).toBe(1);
    expect(f.some((x) => x.neu.length === 2) && !f.some((x) => x.neu.length === 1)).toBe(true);
    expect(dauer(f)).toBeGreaterThan(0);
  });
  it("marks each side's pieces for KaTeX, the cursor as a thin phantom", () => {
    const x = { tok: b, caret: 2, sel: null, weg: null, neu: [4, 5], ms: 0 };
    expect(seitenTex(x, 0, 2)).toBe(String.raw`2 x \htmlClass{f-caret}{\vphantom{X}}`);
    expect(seitenTex(x, 3, 6)).toBe(String.raw`7 \htmlClass{f-neu}{-} \htmlClass{f-neu}{3}`);
  });
});

describe("einsetzBilder", () => {
  it("shows the side formula, takes it, drags it onto the run that goes, lets go, then fades (E2)", () => {
    const a = stuecke(String.raw`E \oint dA`, String.raw`\frac{Q}{\varepsilon_0}`), b = stuecke(String.raw`E \cdot 4 \pi r^2`, String.raw`\frac{Q}{\varepsilon_0}`);
    const { bilder: x, traegt } = einsetzBilder(a, zeilenAkte(a, b));
    expect(traegt).toBe(String.raw`\cdot 4 \pi r^2`);
    expect(x.flatMap((f) => f.maus ?? [])).toEqual(["zeigt", "greift", "zieht", "los"]);
    // While it drags, the run it drags onto is marked; after it lets go, that run fades out.
    const zieht = x.find((f) => f.maus === "zieht")!;
    expect(zieht.tok.slice(zieht.sel![0], zieht.sel![1])).toEqual([String.raw`\oint`, "d", "A"]);
    expect(x.find((f) => f.maus === "los")!.weg).toEqual(zieht.sel);
    expect(x[x.length - 1].tok).toEqual(b);
  });
  it("without a run that goes there is nothing to drag onto: plain fading", () => {
    const a = stuecke("x", "1"), b = stuecke("x + y", "1");
    const e = einsetzBilder(a, zeilenAkte(a, b));
    expect(e.traegt).toBe("");
    expect(e.bilder.some((f) => f.maus)).toBe(false);
  });
});
