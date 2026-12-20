import { describe, expect, it } from "vitest";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import { FELDER, MAX_NEU_JE_ZUG, feldPlatz, feldVon, pruefeZug, signal, vierFelder } from "./felder";

const text = (id: string, schritt: number | undefined, t = "kurz", wer: "tutor" | "ich" = "tutor"): BrettLiegend =>
  ({ art: "text", id, wer, schritt, x: 0, y: 0, text: t }) as BrettLiegend;

describe("4-Felder-Layout (0.8.55, D2)", () => {
  it("places A top left, B top right, C bottom left, D bottom right, inside the frame and apart", () => {
    const f = vierFelder({ x: 100, y: 50, b: 820, h: 420 });
    expect(f.map((x) => x.feld)).toEqual(["A", "B", "C", "D"]);
    expect(f.map((x) => x.titel)).toEqual(FELDER.map((x) => `Feld ${x.feld}: ${x.titel}`));
    const [a, b, c, d] = f.map((x) => x.kiste);
    expect(a.x).toBe(100);
    expect(a.y).toBe(50);
    expect(b.x).toBeGreaterThan(a.x + a.b);
    expect(b.y).toBe(a.y);
    expect(c.x).toBe(a.x);
    expect(c.y).toBeGreaterThan(a.y + a.h);
    expect(d.x).toBe(b.x);
    expect(d.y).toBe(c.y);
    expect(d.x + d.b).toBe(920);
    expect(d.y + d.h).toBe(470);
  });

  it("stacks the n-th element of a field below the title, inside that field", () => {
    const rahmen = { x: 0, y: 0, b: 800, h: 400 };
    const b = vierFelder(rahmen)[1].kiste;
    const p0 = feldPlatz("B", 0, rahmen), p1 = feldPlatz("B", 1, rahmen);
    expect(p0.x).toBeGreaterThan(b.x);
    expect(p0.y).toBeGreaterThan(b.y);
    expect(p1.x).toBe(p0.x);
    expect(p1.y).toBeGreaterThan(p0.y);
    expect(p1.y).toBeLessThan(b.y + b.h);
  });

  it("reads the field of a box title, so the tutor can point at „Feld B“", () => {
    expect(feldVon("Feld B: Skizze & Wirkmodell")).toBe("B");
    expect(feldVon("feld d")).toBe("D");
    expect(feldVon("Feldlinien")).toBeUndefined();
    expect(feldVon("Feld E")).toBeUndefined();
    expect(feldVon(undefined)).toBeUndefined();
  });
});

describe("Ops-Limit und Kurzlabels (Dynamic Drawing)", () => {
  it("lets one or two short elements per move pass", () => {
    expect(pruefeZug([text("a", 1)])).toEqual([]);
    expect(pruefeZug([text("a", 1), text("b", 1, "eins zwei drei vier")])).toEqual([]);
  });

  it("refuses a third element in one move", () => {
    const h = pruefeZug([text("a", 1), text("b", 1), text("c", 1)]);
    expect(MAX_NEU_JE_ZUG).toBe(2);
    expect(h).toHaveLength(1);
    expect(h[0]).toContain("Höchstens 2 neue Elemente je Zug");
  });

  it("refuses a label over 15 words and points to short labels and the chat", () => {
    const fuenfzehn = Array.from({ length: 15 }, (_, i) => `w${i}`).join(" ");
    expect(pruefeZug([text("a", 1, fuenfzehn)])).toEqual([]);
    const h = pruefeZug([text("a", 1, `${fuenfzehn} zuviel`)]);
    expect(h).toHaveLength(1);
    expect(h[0]).toContain("16 Wörter");
    expect(h[0]).toContain("1–4 Wörter");
    expect(h[0]).toContain("Chat");
  });

  it("counts the words of a box title and an arrow label, not of a formula", () => {
    const lang = Array.from({ length: 16 }, () => "x").join(" ");
    expect(pruefeZug([{ art: "kasten", id: "k", wer: "tutor", titel: lang, x: 0, y: 0, b: 1, h: 1 } as BrettLiegend])).toHaveLength(1);
    expect(pruefeZug([{ art: "formel", id: "f", wer: "tutor", formel: `$${lang}$`, x: 0, y: 0 } as BrettLiegend])).toEqual([]);
  });
});

describe("Signalling: das Neueste hervorheben, Älteres dimmen", () => {
  it("marks the newest step's tutor elements active and earlier ones old", () => {
    const s = signal([text("a", 1), text("b", 2), text("c", 3), text("d", 3)]);
    expect(s.aktiv).toEqual(["c", "d"]);
    expect(s.alt).toEqual(["a", "b"]);
  });

  it("highlights at most the last two of a step that laid more (segmenting)", () => {
    const s = signal([text("a", 1), text("b", 1), text("c", 1)]);
    expect(s.aktiv).toEqual(["b", "c"]);
    expect(s.alt).toEqual(["a"]);
  });

  it("follows the tutor's gaze when there is one", () => {
    const s = signal([text("a", 1), text("b", 2)], { id: "a" });
    expect(s.aktiv).toEqual(["a"]);
    expect(s.alt).toEqual(["b"]);
  });

  it("leaves the learner's own writing and boards without steps alone", () => {
    expect(signal([text("a", undefined), text("b", undefined)])).toEqual({ aktiv: [], alt: [] });
    const s = signal([text("a", 1), text("m", 1, "meins", "ich"), text("b", 2)]);
    expect(s.aktiv).toEqual(["b"]);
    expect(s.alt).toEqual(["a"]);
  });
});
