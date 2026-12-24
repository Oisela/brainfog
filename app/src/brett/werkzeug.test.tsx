// @vitest-environment happy-dom
import { fuelle } from "../design/steckplatz";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEISPIEL } from "./beispiel";
import { BrettAbspielen } from "./BrettAbspielen";
import { BrettFlaeche } from "./BrettFlaeche";
import { appZustand, meldeBrett, meldeBuehne } from "../buehne/zustand";
import { Karte } from "./karten";
// The 3D tile comes in lazily with three.js, a PDF cut-out with pdf.js; loaded here, their first
// load from disk (seconds on Windows) does not count against the first test that shows one.
import "./kacheln/DreiD";
import "pdfjs-dist/legacy/build/pdf.mjs";
import { bezug, kennung, verschoben } from "./stand";
import { BRETT_GELEERT } from "./leeren";
import { ausschnitt, ausschnittGroesse, bild, eigeneFormel, gegenteil, gegenteilAlle, gezeigteStelle, leeren, strich, verbindungsPfad, verbindungsText, werkzeug } from "./werkzeug";
import type { BrettVerbindung } from "../../../typen/BrettVerbindung";
import { hoereVorlagen, setzeTutorAnfragenZurueck } from "../tutor/anfrage";
// The 3D tile loads three.js and a cut-out pdf.js lazily; loaded here, with the file, they do not eat
// into one test's 5 s on a busy PC (the first such test timed out, the rest of its block followed).
import "./kacheln/DreiD";
import "pdfjs-dist/legacy/build/pdf.mjs";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import { vorlesungAufnahme } from "../vorlesung/aufnahme";
import type { Spieler } from "../vorlesung/stelle";

const protokoll = vi.hoisted(() => vi.fn(async (_befehl: string, _a?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: protokoll,
  convertFileSrc: (p: string) => `asset://${p}`,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const EIGEN: BrettLiegend = { art: "text", id: "EIGEN", text: "meins", wer: "ich", x: 3, y: 4 };
const STRICH: BrettLiegend = { art: "strich", id: "STRICH", punkte: [[7, 8], [9, 9.5]], wer: "ich" };
const [TITEL, KASTEN] = BEISPIEL.elemente;
const STAND: BrettStand = {
  ...BEISPIEL,
  elemente: [...BEISPIEL.elemente, EIGEN, STRICH],
  // V3 is the tutor's and lies from step 1 on.
  verbindungen: [...BEISPIEL.verbindungen, { id: "V2", von: "EIGEN", nach: KASTEN.id, wer: "ich" }, { id: "V3", von: TITEL.id, nach: KASTEN.id, wer: "tutor" }],
};

describe("Stift, Formel und Schieben als Ereignis", () => {
  it("curves out of a tile and into the actual edge of the target", () => {
    const a = { x: 0, y: 0, b: 50, h: 50 };
    const b = { x: 80, y: 80, b: 50, h: 50 };
    const { d, anlauf, zentrum } = verbindungsPfad([[50, 45], [85, 80]], a, b);
    expect(d).toBe("M50,45C67.5,45 85,62.5 85,80");
    expect(anlauf).toEqual([85, 62.5]);
    expect(zentrum).toEqual({ x: 74.0625, y: 55.9375 });
  });

  it("writes a stroke in tenths of a unit, without repeats, never over 2000 points", () => {
    expect(strich([[70, 80], [70.2, 80.1], [93, 95.4]], "S")).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "strich", id: "S", punkte: [[7, 8], [9.3, 9.5]] },
    });
    expect(strich([], "S")).toBeNull();
    const lang = strich(Array.from({ length: 5000 }, (_, i) => [i * 3, 0] as [number, number]), "S") as { element: { punkte: number[][] } };
    expect(lang.element.punkte.length).toBeLessThanOrEqual(2000);
    // Start and end stay where he drew them.
    expect(lang.element.punkte[0]).toEqual([0, 0]);
    expect(lang.element.punkte.at(-1)).toEqual([1499.7, 0]);
  });

  it("lays his LaTeX as exactly one formula, with or without his own dollar signs", () => {
    const formel = (f: string) => ({ art: "brett_lege", wer: "ich", element: { art: "formel", id: "F", formel: f, x: 12, y: -5 } });
    expect(eigeneFormel(" \\frac{a}{b} ", 123, -47, "F")).toEqual(formel("$\\frac{a}{b}$"));
    expect(eigeneFormel("$E = mc^2$", 123, -47, "F")).toEqual(formel("$E = mc^2$"));
    expect(eigeneFormel("$$E = mc^2$$", 123, -47, "F")).toEqual(formel("$E = mc^2$"));
    expect(eigeneFormel("  ", 0, 0, "F")).toBeNull();
    expect(eigeneFormel("$$", 0, 0, "F")).toBeNull();
    expect(eigeneFormel("$$$$", 0, 0, "F")).toBeNull();
    expect(eigeneFormel("$$   $$", 0, 0, "F")).toBeNull();
  });

  it("lays a place from the PDF as his own cut-out, as high as the place needs (A8)", () => {
    // A quarter of an A4 page's height over half its width: 40 units wide, 28 high, plus the source line.
    const d = { quelle: "Optik/Skript.pdf", seite: 42, bereich: { x: 0.1, y: 0.2, b: 0.5, h: 0.25 }, text: " Gauß:\n  nur die Ladung innen zählt ", format: Math.SQRT2 };
    expect(ausschnitt(d, 123, -47, "A")).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "ausschnitt", id: "A", quelle: "Optik/Skript.pdf", seite: 42, bereich: d.bereich, text: "Gauß: nur die Ladung innen zählt", x: 12, y: -5, b: 40, h: 32 },
    });
    // A scan has no text, and the core wants one; a long one is cut by characters.
    const el = (text: string, bereich = d.bereich) => ausschnitt({ ...d, text, bereich }, 0, 0, "A").element as { text: string; bereich: typeof d.bereich };
    expect(el("  ").text).toBe("Seite 42");
    expect([...el("😀".repeat(400)).text]).toHaveLength(300);
    // Rounded to thousandths, but never over the edge of the page, and never zero width or height.
    const rand = el("x", { x: 0.3335, y: 0, b: 0.6665, h: 1 }).bereich;
    expect(rand.x).toBe(0.334);
    expect(rand.x + rand.b).toBeLessThanOrEqual(1);
    expect(rand.h).toBe(1);
    const winzig = ausschnitt({ ...d, bereich: { x: 0.9999, y: 0.9999, b: 0.0001, h: 0.0001 } }, 0, 0, "A").element as { bereich: typeof d.bereich; h: number };
    expect(winzig.bereich.b).toBeGreaterThanOrEqual(0.001);
    expect(winzig.bereich.h).toBeGreaterThanOrEqual(0.001);
    expect(winzig.bereich.x + winzig.bereich.b).toBeLessThanOrEqual(1);
    expect(winzig.bereich.y + winzig.bereich.h).toBeLessThanOrEqual(1);
    expect(Number.isFinite(winzig.h)).toBe(true);
  });

  it("lays a pasted picture as his own tile around the point, as wide as a cut-out at most (I4)", () => {
    // 800 × 600 pixels: 40 units wide, 30 high, its middle at world pixel (500, 300).
    expect(bild("anhang/wb/A.png", 800, 600, 500, 300, "B")).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "bild", id: "B", pfad: "anhang/wb/A.png", x: 30, y: 15, b: 40, h: 30 },
    });
    // A small picture keeps its own size, a thin one at least one unit.
    expect(bild("anhang/wb/A.png", 120, 3, 0, 0, "B").element).toMatchObject({ b: 12, h: 1 });
    // A tall portrait picture is also bounded in height while keeping its aspect ratio (#2451).
    expect(bild("anhang/wb/H.png", 600, 1200, 500, 500, "H").element).toMatchObject({ b: 24, h: 48 });
    // Zero, negative or non-finite image dimensions never divide by zero or yield NaN (#2623).
    const leer = bild("anhang/wb/Z.png", 0, 0, 500, 300, "Z").element as { x: number; y: number; b: number; h: number };
    expect(leer).toMatchObject({ b: 40, h: 48, x: 30, y: 6 });
    const kaputt = bild("anhang/wb/N.png", -100, Number.NaN, 500, 300, "N").element as { x: number; y: number; b: number; h: number };
    expect([kaputt.x, kaputt.y, kaputt.b, kaputt.h].every(Number.isFinite)).toBe(true);
    expect(kaputt.b).toBeGreaterThan(0);
    expect(kaputt.h).toBeGreaterThan(0);
  });

  it("resizes a cut-out at its corner: the place keeps its shape, the source line its room (T2, F38)", () => {
    const el = { art: "ausschnitt", id: "A", b: 40, h: 32 } as const;
    // 20 units wider: the picture (28 high) grows by half, the source line stays 4.
    expect(ausschnittGroesse(el, 200)).toEqual({ art: "brett_aendere", wer: "ich", id: "A", felder: { b: 60, h: 46 } });
    expect(ausschnittGroesse(el, -200)).toEqual({ art: "brett_aendere", wer: "ich", id: "A", felder: { b: 20, h: 18 } });
    // Never smaller than a readable tile; less than half a unit changes nothing.
    expect(ausschnittGroesse(el, -1000)!.felder).toEqual({ b: 12, h: 12 });
    expect(ausschnittGroesse(el, 4)).toBeNull();
  });

  it("moves a stroke by replacing its points as a whole", () => {
    expect(verschoben(STRICH, 20, -10)).toEqual({ art: "brett_aendere", wer: "ich", id: "STRICH", felder: { punkte: [[9, 7], [11, 8.5]] } });
    expect(verschoben(STRICH, 3, 3)).toBeNull();
  });

  it("draws a stroke as a path in its box", () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(<Karte el={STRICH} />));
    const el = host.querySelector<HTMLElement>('[data-id="STRICH"]')!;
    expect(el.style.cssText).toContain("left: 70px; top: 80px; width: 20px; height: 15px");
    expect(el.querySelector("path")?.getAttribute("d")).toBe("M0,0L20,15");
    act(() => root.unmount());
  });
});

describe("Rückgängig", () => {
  beforeEach(() => werkzeug.leere());

  it("knows the opposite of everything he does", () => {
    expect(gegenteil({ art: "brett_lege", wer: "ich", element: { art: "text", id: "N", text: "x", x: 0, y: 0 } }, STAND, () => "NEU")).toEqual({
      zurueck: [{ art: "brett_weg", wer: "ich", id: "N" }],
    });
    expect(gegenteil({ art: "brett_verbinde", wer: "ich", id: "V", von: "a", nach: "b" }, STAND, () => "NEU")).toEqual({
      zurueck: [{ art: "brett_weg", wer: "ich", id: "V" }],
    });
    // Moving back: the fields as they were; one he added goes away again.
    expect(gegenteil({ art: "brett_aendere", wer: "ich", id: "EIGEN", felder: { x: 9, y: 9, farbe: "rot" } }, STAND, () => "NEU")).toEqual({
      zurueck: [{ art: "brett_aendere", wer: "ich", id: "EIGEN", felder: { x: 3, y: 4, farbe: null } }],
    });
  });

  it("lays an erased element again under a new ID, with its connections", () => {
    let n = 0;
    expect(gegenteil({ art: "brett_weg", wer: "ich", id: "EIGEN" }, STAND, () => `NEU${++n}`)).toEqual({
      zurueck: [
        { art: "brett_lege", wer: "ich", element: { art: "text", id: "NEU1", text: "meins", x: 3, y: 4 } },
        { art: "brett_verbinde", wer: "ich", id: "NEU2", von: "NEU1", nach: KASTEN.id },
      ],
      ersetzt: [["EIGEN", "NEU1"], ["V2", "NEU2"]],
    });
    expect(gegenteil({ art: "brett_weg", wer: "ich", id: "V2" }, STAND, () => "NEU")).toEqual({
      zurueck: [{ art: "brett_verbinde", wer: "ich", id: "NEU", von: "EIGEN", nach: KASTEN.id }],
      ersetzt: [["V2", "NEU"]],
    });
    // Nothing to take back for what does not lie.
    expect(gegenteil({ art: "brett_weg", wer: "ich", id: "fehlt" }, STAND, () => "NEU")).toBeNull();
  });

  it("takes back the last thing on this board, and follows an element laid again to its new ID", async () => {
    const geschrieben: unknown[] = [];
    const schreiben = async (e: unknown) => void geschrieben.push(e);
    werkzeug.merke("B", gegenteil({ art: "brett_aendere", wer: "ich", id: "EIGEN", felder: { x: 9 } }, STAND, () => "X"));
    werkzeug.merke("B", gegenteil({ art: "brett_weg", wer: "ich", id: "EIGEN" }, STAND, () => "NEU"));
    werkzeug.merke("ANDERES", { zurueck: [{ art: "brett_weg", wer: "ich", id: "fremd" }] });
    expect(werkzeug.tiefe("B")).toBe(2);
    await werkzeug.zurueck("B", schreiben);
    await werkzeug.zurueck("B", schreiben);
    expect(geschrieben.map((e) => (e as { art: string }).art)).toEqual(["brett_lege", "brett_verbinde", "brett_aendere"]);
    // The move is taken back on the element as it lies now.
    expect(geschrieben[2]).toEqual({ art: "brett_aendere", wer: "ich", id: "NEU", felder: { x: 3 } });
    expect(werkzeug.tiefe("B")).toBe(0);
    expect(werkzeug.tiefe("ANDERES")).toBe(1);
    await werkzeug.zurueck("B", schreiben);
    expect(geschrieben).toHaveLength(3);
  });

  it("follows a connection laid again to its new ID: connect, erase, take back twice", async () => {
    const geschrieben: unknown[] = [];
    const schreiben = async (e: unknown) => void geschrieben.push(e);
    // He connected (V2), then erased the connection itself.
    werkzeug.merke("B", gegenteil({ art: "brett_verbinde", wer: "ich", id: "V2", von: "EIGEN", nach: KASTEN.id }, STAND, () => "X"));
    werkzeug.merke("B", gegenteil({ art: "brett_weg", wer: "ich", id: "V2" }, STAND, () => "V9"));
    await werkzeug.zurueck("B", schreiben);
    await werkzeug.zurueck("B", schreiben);
    expect(geschrieben).toEqual([
      { art: "brett_verbinde", wer: "ich", id: "V9", von: "EIGEN", nach: KASTEN.id },
      { art: "brett_weg", wer: "ich", id: "V9" },
    ]);
    // The same when the connection went with its erased element.
    werkzeug.leere();
    geschrieben.length = 0;
    let n = 0;
    werkzeug.merke("B", gegenteil({ art: "brett_verbinde", wer: "ich", id: "V2", von: "EIGEN", nach: KASTEN.id }, STAND, () => "X"));
    werkzeug.merke("B", gegenteil({ art: "brett_weg", wer: "ich", id: "EIGEN" }, STAND, () => `NEU${++n}`));
    await werkzeug.zurueck("B", schreiben);
    await werkzeug.zurueck("B", schreiben);
    expect(geschrieben.at(-1)).toEqual({ art: "brett_weg", wer: "ich", id: "NEU2" });
  });
});

describe("Eigene Zeile im Verlauf", () => {
  beforeEach(() => werkzeug.leere());

  it("takes the mark of his own line back when the line is refused, so a real message is not swallowed (KB5)", async () => {
    protokoll.mockImplementation(async (befehl: string) => {
      if (befehl === "wb_protokoll") throw new Error("abgelehnt");
      return null;
    });
    try {
      werkzeug.merke("B", { zurueck: [{ art: "brett_weg", wer: "ich", id: "EIGEN" }] });
      await new Promise((r) => setTimeout(r, 0));
      expect(werkzeug.eigeneZeile()).toBe(false);
    } finally {
      protokoll.mockImplementation(async () => null);
    }
    // Written: the log growing for it is no news, once.
    werkzeug.merke("B", { zurueck: [{ art: "brett_weg", wer: "ich", id: "EIGEN" }] });
    await new Promise((r) => setTimeout(r, 0));
    expect(werkzeug.eigeneZeile()).toBe(true);
    expect(werkzeug.eigeneZeile()).toBe(false);
  });

  it("consumes a burst of own lines in one eigeneZeile() check so a later tutor event is not swallowed", () => {
    werkzeug.merke("B", { zurueck: [{ art: "brett_weg", wer: "ich", id: "E1" }] });
    werkzeug.merke("B", { zurueck: [{ art: "brett_weg", wer: "ich", id: "E2" }] });
    expect(werkzeug.eigeneZeile()).toBe(true);
    expect(werkzeug.eigeneZeile()).toBe(false);
  });

  it("does not loop infinitely on a cycle in ersetzt and restores von_seite in gegenteil", async () => {
    const geschrieben: unknown[] = [];
    werkzeug.merke("B", { zurueck: [{ art: "brett_weg", wer: "ich", id: "A" }], ersetzt: [["A", "B"], ["B", "A"]] });
    await werkzeug.zurueck("B", async (e) => {
      geschrieben.push(e);
    });
    expect(geschrieben).toHaveLength(1);

    const g = gegenteil(
      { art: "brett_aendere", wer: "ich", id: "V2", felder: { von_seite: "links" } },
      {
        ...STAND,
        verbindungen: [{ id: "V2", von: "EIGEN", nach: KASTEN.id, von_seite: "oben", wer: "ich" }],
      },
      () => "X",
    );
    expect(g).toEqual({
      zurueck: [{ art: "brett_aendere", wer: "ich", id: "V2", felder: { von_seite: "oben" } }],
    });
  });
});

describe("Zeigen", () => {
  const r = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });
  const kachel = { id: "R", art: "rechnung" };
  const aussen = r(100, 100, 400, 200);
  const teile = [
    { r: r(100, 100, 400, 50), zeile: 0 },
    { r: r(100, 150, 400, 50), zeile: 1 },
    { r: r(300, 160, 40, 30), zeile: 1, marke: "t-e" },
  ];

  it("names the term he circled, else the line, else the point on the tile", () => {
    expect(gezeigteStelle(kachel, aussen, r(290, 150, 60, 50), teile)).toEqual({ kachel: "R", zeile: 1, marke: "t-e" });
    expect(gezeigteStelle(kachel, aussen, r(120, 110, 40, 20), teile)).toEqual({ kachel: "R", zeile: 0 });
    expect(gezeigteStelle({ id: "T", art: "text" }, aussen, r(180, 140, 40, 20), [])).toEqual({ kachel: "T", punkt: [0.25, 0.25] });
  });

  it("names only the tile where a point would be in its axes", () => {
    expect(gezeigteStelle({ id: "G", art: "graph" }, aussen, r(180, 140, 40, 20), [])).toEqual({ kachel: "G" });
    expect(gezeigteStelle({ id: "D", art: "dreid" }, aussen, r(180, 140, 40, 20), [])).toEqual({ kachel: "D" });
  });

  it("tells the tutor the place with the element", () => {
    // In the field only words, the line counted from 1; the ID and the tools' fields go unseen (finding 6).
    expect(bezug(TITEL, { kachel: TITEL.id, zeile: 1, marke: "t-e" })).toBe("Zu „Brewster-Winkel“, Zeile 2: ");
    expect(kennung(TITEL, { kachel: TITEL.id, zeile: 1, marke: "t-e" })).toBe(`${TITEL.id}, zeile 1, marke t-e`);
    expect(bezug(TITEL, { kachel: TITEL.id, punkt: [0.25, 0.5] })).toBe("Zu „Brewster-Winkel“: ");
    expect(kennung(TITEL, { kachel: TITEL.id, punkt: [0.25, 0.5] })).toBe(`${TITEL.id}, punkt [0.25, 0.5]`);
    expect(kennung(TITEL)).toBe(TITEL.id);
  });
});

describe("Werkzeuge auf dem Brett", () => {
  let box: HTMLDivElement;
  let root: Root;
  const aendern = vi.fn(async (_e: Record<string, unknown>) => STAND);
  beforeEach(async () => {
    aendern.mockClear();
    protokoll.mockClear();
    werkzeug.leere();
    werkzeug.setze("schieben");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    await act(async () => root.render(<BrettAbspielen stand={STAND} aendern={aendern} />));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    setzeTutorAnfragenZurueck();
  });
  const zeiger = async (ziel: Element, typ: string, x: number, y = 0, unter: Element | null = ziel) => {
    // Happy DOM has no layout, so simulate hit testing independently of pointer capture.
    const treffer = vi.spyOn(document, "elementFromPoint").mockReturnValue(unter);
    try {
      await act(async () => void ziel.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y })));
    } finally {
      treffer.mockRestore();
    }
  };
  const nimm = (w: Parameters<typeof werkzeug.setze>[0]) => act(async () => werkzeug.setze(w));
  const raum = () => box.querySelector<HTMLElement>(".brett-raum")!;
  const stueck = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const zoom = () => Number(/scale\(([^)]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)![1]);

  it("draws with the pen: one stroke on release, and it can be taken back", async () => {
    await nimm("stift");
    const k = zoom();
    await zeiger(raum(), "pointerdown", 100, 100);
    await zeiger(raum(), "pointermove", 100 + 50 * k, 100);
    expect(box.querySelector(".brett-spur")).not.toBeNull();
    expect(aendern).not.toHaveBeenCalled();
    await zeiger(raum(), "pointerup", 100 + 50 * k, 100);
    expect(aendern).toHaveBeenCalledTimes(1);
    const el = (aendern.mock.calls[0][0] as { element: { art: string; id: string; punkte: number[][] } }).element;
    expect(el.art).toBe("strich");
    expect(el.punkte.at(-1)![0] - el.punkte[0][0]).toBeCloseTo(5);
    await act(async () => werkzeug.zurueck(STAND.id, aendern));
    expect(aendern.mock.calls[1][0]).toEqual({ art: "brett_weg", wer: "ich", id: el.id });
  });

  it("keeps each stroke drawn until its ID lies in the state, also while the next is drawn (audit finding 5)", async () => {
    // The core has not answered yet: two strokes quickly one after the other.
    aendern.mockImplementation(() => new Promise(() => {}));
    await nimm("stift");
    const k = zoom();
    const spuren = () => box.querySelectorAll(".brett-spur").length;
    await zeiger(raum(), "pointerdown", 100, 100);
    await zeiger(raum(), "pointermove", 100 + 50 * k, 100);
    await zeiger(raum(), "pointerup", 100 + 50 * k, 100);
    await zeiger(raum(), "pointerdown", 100, 200);
    await zeiger(raum(), "pointermove", 100 + 50 * k, 200);
    expect(spuren()).toBe(2);
    await zeiger(raum(), "pointerup", 100 + 50 * k, 200);
    expect(spuren()).toBe(2);
    const [erster, zweiter] = aendern.mock.calls.map((c) => (c[0] as { element: BrettLiegend }).element);
    // The first comes back as an element: its preview goes, the second stays.
    await act(async () => root.render(<BrettAbspielen stand={{ ...STAND, elemente: [...STAND.elemente, { ...erster, wer: "ich" } as BrettLiegend] }} aendern={aendern} />));
    expect(spuren()).toBe(1);
    await act(async () => root.render(<BrettAbspielen stand={{ ...STAND, elemente: [...STAND.elemente, { ...erster, wer: "ich" }, { ...zweiter, wer: "ich" }] as BrettLiegend[] }} aendern={aendern} />));
    expect(spuren()).toBe(0);
    aendern.mockImplementation(async () => STAND);
  });

  it("ends a stroke whose release it never saw, and another tool draws nothing on (feedback 1. 12., B5)", async () => {
    await nimm("stift");
    const k = zoom();
    await zeiger(raum(), "pointerdown", 100, 100);
    await zeiger(raum(), "pointermove", 100 + 50 * k, 100);
    // Let go where the surface does not hear it (the tool bar, an applet, outside the window).
    await nimm("schieben");
    const los = new PointerEvent("pointermove", { bubbles: true, button: -1, buttons: 0, pointerId: 1, clientX: 100 + 90 * k, clientY: 300 });
    await act(async () => void raum().dispatchEvent(los));
    await zeiger(raum(), "pointerdown", 100 + 90 * k, 300);
    await zeiger(raum(), "pointermove", 100 + 120 * k, 400);
    await zeiger(raum(), "pointerup", 100 + 120 * k, 400);
    // The stroke as he drew it, once, and nothing after the tool changed.
    expect(aendern).toHaveBeenCalledTimes(1);
    const punkte = (aendern.mock.calls[0][0] as { element: { art: string; punkte: number[][] } }).element.punkte;
    expect(punkte.at(-1)![0] - punkte[0][0]).toBeCloseTo(5);
    expect(punkte.every((p) => p[1] === punkte[0][1])).toBe(true);
  });

  it("does not move elements while another tool is taken", async () => {
    await nimm("stift");
    await zeiger(stueck(TITEL.id), "pointerdown", 10);
    await zeiger(stueck(TITEL.id), "pointerup", 400);
    expect(aendern.mock.calls.map((c) => c[0].art)).toEqual(["brett_lege"]);
  });

  it("connects two tiles by dragging from one to the other", async () => {
    await nimm("verbinden");
    await zeiger(stueck(TITEL.id), "pointerdown", 10);
    await zeiger(raum(), "pointermove", 60);
    await zeiger(stueck("EIGEN"), "pointerup", 90);
    expect(aendern.mock.calls).toEqual([[{ art: "brett_verbinde", wer: "ich", id: expect.stringMatching(/^[0-9A-Z]{26}$/), von: TITEL.id, nach: "EIGEN" }]]);
    aendern.mockClear();
    // Onto itself or onto the empty plane: nothing.
    await zeiger(stueck(TITEL.id), "pointerdown", 10);
    await zeiger(stueck(TITEL.id), "pointerup", 12);
    await zeiger(stueck(TITEL.id), "pointerdown", 10);
    await zeiger(raum(), "pointerup", 300);
    expect(aendern).not.toHaveBeenCalled();
  });

  it("connects a note tile to a PDF tile from an edge handle", async () => {
    await import("./kacheln/Notiz");
    const notiz: BrettLiegend = { id: "NOTIZ", art: "notiz", ziel: "DATEI", x: 0, y: 0, b: 20, h: 15, wer: "ich" };
    const pdf = ({ id: "PDF", art: "pdf", ziel: "BLATT", x: 30, y: 0, b: 20, h: 15, wer: "ich" }) as unknown as BrettLiegend;
    await act(async () => root.render(<BrettFlaeche stand={{ ...STAND, elemente: [notiz, pdf], verbindungen: [] }} aendern={aendern} />));
    await zeiger(stueck(notiz.id), "pointerover", 10);
    const griffe = box.querySelectorAll('[data-verbinde-von="NOTIZ"]');
    expect(griffe).toHaveLength(4);
    await zeiger(griffe[1], "pointerdown", 10);
    await zeiger(raum(), "pointermove", 60);
    expect(box.querySelector(".brett-spur.verbinden path")).not.toBeNull();
    await zeiger(stueck(pdf.id), "pointerup", 90);
    expect(aendern).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      art: "brett_verbinde", von: notiz.id, nach: pdf.id,
    }));
  });

  it("ignores throwing setPointerCapture across pan, connect handle, resize handle and pen (#1675)", async () => {
    const zeigerFehler = vi.fn(() => {
      throw new DOMException("No active pointer with the given id", "NotFoundError");
    });
    raum().setPointerCapture = zeigerFehler;

    // 1. Middle-button pan continues cleanly when setPointerCapture throws.
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    const vor = welt.style.transform;
    await act(async () => void raum().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 1, pointerId: 10, clientX: 20, clientY: 20 })));
    await act(async () => void raum().dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 10, clientX: 60, clientY: 50 })));
    await act(async () => void raum().dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 10 })));
    expect(welt.style.transform).not.toBe(vor);

    // 2. Connect handle drag continues when setPointerCapture throws.
    await act(async () => root.render(<BrettAbspielen stand={{ ...STAND, cortex: "T3" }} aendern={aendern} />));
    await zeiger(stueck(EIGEN.id), "pointerover", 10);
    const griff = box.querySelector(`[data-verbinde-von="${EIGEN.id}"]`)!;
    await zeiger(griff, "pointerdown", 10);
    await zeiger(stueck(TITEL.id), "pointerup", 10);
    expect(aendern).toHaveBeenLastCalledWith(expect.objectContaining({ art: "brett_verbinde", von: EIGEN.id, nach: TITEL.id }));

    // 3. Resize handle drag continues when setPointerCapture throws.
    await zeiger(stueck(KASTEN.id), "pointerdown", 10);
    await zeiger(stueck(KASTEN.id), "pointerup", 10);
    const zieh = box.querySelector('[data-ziehe="e"]')!;
    await zeiger(zieh, "pointerdown", 10);
    await zeiger(raum(), "pointermove", 50);
    await zeiger(raum(), "pointerup", 50);
    expect(aendern).toHaveBeenLastCalledWith(expect.objectContaining({ art: "brett_aendere", id: KASTEN.id }));

    // 4. Pen draw continues when setPointerCapture throws.
    await nimm("stift");
    await zeiger(raum(), "pointerdown", 100, 100);
    await zeiger(raum(), "pointermove", 150, 100);
    await zeiger(raum(), "pointerup", 150, 100);
    expect(aendern).toHaveBeenLastCalledWith(expect.objectContaining({ art: "brett_lege", element: expect.objectContaining({ art: "strich" }) }));
    expect(zeigerFehler).toHaveBeenCalledTimes(5);
  });

  it("edits and removes a selected connection using the board events", async () => {
    const griff = box.querySelector('[data-verbindung="V2"] .brett-verbindung-griff')!;
    const klick = (ziel: Element, typ = "click") =>
      act(async () => void ziel.dispatchEvent(new MouseEvent(typ, { bubbles: true })));
    await klick(griff);
    expect(box.querySelector('[role="toolbar"][aria-label="Verbindung"]')).not.toBeNull();
    await klick(griff, "dblclick");
    const eingabe = box.querySelector<HTMLInputElement>('[aria-label="Beschriftung der Verbindung"]')!;
    eingabe.value = " " + "😀".repeat(201) + " ";
    await act(async () => eingabe.blur());
    expect(aendern).toHaveBeenLastCalledWith({
      art: "brett_aendere", wer: "ich", id: "V2", felder: { text: "😀".repeat(200) },
    });
    await act(async () => werkzeug.zurueck(STAND.id, aendern));
    expect(aendern).toHaveBeenLastCalledWith({
      art: "brett_aendere", wer: "ich", id: "V2", felder: { text: null },
    });
    await act(async () => void raum().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Delete" })));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_weg", wer: "ich", id: "V2" });
  });

  it("shows the four docking points of the target and docks where it is let go (0.8.20)", async () => {
    await nimm("verbinden");
    const t = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([^)]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform);
    const [tx, ty, k] = t ? [Number(t[1]), Number(t[2]), Number(t[3])] : [0, 0, zoom()];
    const bildschirm = (w: [number, number]): [number, number] => [w[0] * k + tx, w[1] * k + ty];
    await zeiger(stueck(TITEL.id), "pointerdown", 10);
    // Over the middle of the target tile: its four points show.
    const mitteWelt: [number, number] = [EIGEN.x * 10 + 20, EIGEN.y * 10 + 10];
    await zeiger(raum(), "pointermove", ...bildschirm(mitteWelt), stueck("EIGEN"));
    expect([...box.querySelectorAll("[data-andockpunkt]")].map((c) => c.getAttribute("data-andockpunkt"))).toEqual(["oben", "rechts", "unten", "links"]);
    // Happy DOM measures no tile, so the four points lie together; which one is let go on is told by `naechsteSeite` (geometrie test).
    const kreis = box.querySelector("[data-andockpunkt=\"oben\"]")!;
    const oben: [number, number] = [Number(kreis.getAttribute("cx")), Number(kreis.getAttribute("cy"))];
    await zeiger(stueck("EIGEN"), "pointerup", ...bildschirm(oben));
    expect(aendern.mock.calls).toEqual([[{ art: "brett_verbinde", wer: "ich", id: expect.any(String), von: TITEL.id, nach: "EIGEN", seite: expect.stringMatching(/^(oben|rechts|unten|links)$/) }]]);
  });

  it("keeps the point of the start tile an arrow is drawn from (VA2)", async () => {
    await act(async () => root.render(<BrettFlaeche stand={{ ...STAND, cortex: "T3" }} aendern={aendern} />));
    await zeiger(stueck(EIGEN.id), "pointerover", 10);
    const griffe = [...box.querySelectorAll(`[data-verbinde-von="${EIGEN.id}"]`)];
    expect(griffe.map((g) => g.getAttribute("data-seite"))).toEqual(["oben", "rechts", "unten", "links"]);
    await zeiger(griffe[1], "pointerdown", 10);
    await zeiger(stueck(TITEL.id), "pointerup", 10);
    expect(aendern).toHaveBeenLastCalledWith(
      expect.objectContaining({ art: "brett_verbinde", von: EIGEN.id, nach: TITEL.id, von_seite: "rechts" }),
    );
  });

  it("creates a connected note when a handle is released on the empty board", async () => {
    await act(async () => root.render(<BrettFlaeche stand={{ ...STAND, cortex: "T3" }} aendern={aendern} />));
    await zeiger(stueck(EIGEN.id), "pointerover", 10);
    const griff = () => box.querySelector(`[data-verbinde-von="${EIGEN.id}"]`)!;
    await zeiger(griff(), "pointerdown", 10);
    await zeiger(raum(), "pointerup", -100, 290, null);
    expect(protokoll.mock.calls.map(([befehl]) => befehl)).not.toContain("brett_karte_anlegen");

    await zeiger(griff(), "pointerdown", 10);
    await protokoll.withImplementation(async (befehl) => befehl === "brett_karte_anlegen" ? { kachel: "NEU", datei: "DATEI" } : null,
      () => zeiger(raum(), "pointerup", 210, 290));
    expect(protokoll).toHaveBeenCalledWith("brett_karte_anlegen", {
      id: STAND.id, x: expect.any(Number), y: expect.any(Number), kachel: expect.any(String), von: EIGEN.id,
    });
    const { kachel } = protokoll.mock.calls.find(([befehl]) => befehl === "brett_karte_anlegen")![1] as { kachel: string };
    await act(async () => werkzeug.zurueck(STAND.id, aendern));
    expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_weg", wer: "ich", id: kachel });
  });

  it("offers all three arrow directions and preserves direction through undo", async () => {
    const gruppe = () => box.querySelector('[data-verbindung="V2"]')!;
    const pfeile = () => gruppe().querySelectorAll("polygon");
    expect(pfeile()).toHaveLength(1);
    await act(async () => void gruppe().dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const menue = box.querySelector<HTMLSelectElement>('select[aria-label="Richtung"]')!;
    expect([...menue.options].map((o) => o.value)).toEqual(["ohne", "ziel", "beide"]);
    menue.value = "beide";
    await act(async () => void menue.dispatchEvent(new Event("change", { bubbles: true })));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "V2", felder: { richtung: "beide" } });
    await act(async () => werkzeug.zurueck(STAND.id, aendern));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "V2", felder: { richtung: null } });
    for (const richtung of ["beide", "ohne"] as const) {
      const stand = { ...STAND, verbindungen: STAND.verbindungen.map((v) => v.id === "V2" ? { ...v, richtung } : v) };
      await act(async () => root.render(<BrettAbspielen stand={stand} aendern={aendern} />));
      expect(pfeile()).toHaveLength(richtung === "beide" ? 2 : 0);
      const rueck = gegenteil({ art: "brett_weg", wer: "ich", id: "V2" }, stand, () => "NEU");
      expect(rueck?.zurueck[0]).toMatchObject({ art: "brett_verbinde", richtung });
    }
  });

  it("docks an arrow at a chosen side and gives the side back through undo (0.8.20)", async () => {
    const gruppe = () => box.querySelector('[data-verbindung="V2"]')!;
    await act(async () => void gruppe().dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const menue = box.querySelector<HTMLSelectElement>('select[aria-label="Andockpunkt"]')!;
    expect([...menue.options].map((o) => o.value)).toEqual(["", "oben", "rechts", "unten", "links"]);
    menue.value = "oben";
    await act(async () => void menue.dispatchEvent(new Event("change", { bubbles: true })));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "V2", felder: { seite: "oben" } });
    await act(async () => werkzeug.zurueck(STAND.id, aendern));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "V2", felder: { seite: null } });
    menue.value = "";
    await act(async () => void menue.dispatchEvent(new Event("change", { bubbles: true })));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "V2", felder: { seite: null } });
  });

  it("colors a connection and zooms to its tiles from the bar, like a tile", async () => {
    const gruppe = () => box.querySelector<SVGGElement>('[data-verbindung="V2"]')!;
    const klick = (ziel: Element) => act(async () => void ziel.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await klick(gruppe());
    const leiste = box.querySelector('[role="toolbar"][aria-label="Verbindung"]')!;
    expect([...leiste.querySelectorAll("[aria-label]")].map((k) => k.getAttribute("aria-label")))
      .toEqual(["Entfernen", "Farbe", "Auf die Kachel zoomen", "Beschriftung bearbeiten", "Richtung", "Andockpunkt"]);
    await klick(leiste.querySelector('[aria-label="Farbe"]')!);
    await klick(box.querySelector('[aria-label="Farbe der Verbindung"] [aria-label="Grün"]')!);
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "V2", felder: { farbe: "gruen" } });
    await act(async () => werkzeug.zurueck(STAND.id, aendern));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "V2", felder: { farbe: null } });
    const stand = { ...STAND, verbindungen: STAND.verbindungen.map((v) => v.id === "V2" ? { ...v, farbe: "gruen" as const } : v) };
    await act(async () => root.render(<BrettAbspielen stand={stand} aendern={aendern} />));
    expect(gruppe().style.color).not.toBe("");
    // The test DOM has no layout: every tile measures 300 × 200 px at its style's place, so the zoom has boxes to frame.
    const zahl = (n: HTMLElement, k: "left" | "top") => parseFloat(n.style[k]) || 0;
    const masse = { offsetLeft: (n: HTMLElement) => zahl(n, "left"), offsetTop: (n: HTMLElement) => zahl(n, "top"), offsetWidth: () => 300, offsetHeight: () => 200 };
    const alt = Object.keys(masse).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(masse)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    try {
      await act(async () => root.render(<BrettAbspielen stand={{ ...stand }} aendern={aendern} />));
      const welt = () => box.querySelector<HTMLElement>(".brett-welt")!.style.transform;
      const vorher = welt();
      await klick(box.querySelector('[role="toolbar"][aria-label="Verbindung"] [aria-label="Auf die Kachel zoomen"]')!);
      expect(welt()).not.toBe(vorher);
    } finally {
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
    await act(async () => root.render(<BrettAbspielen stand={STAND} aendern={aendern} />));
    await klick(box.querySelector('[data-verbindung="V3"]')!);
    expect(box.querySelector<HTMLButtonElement>('[aria-label="Verbindung"] [aria-label="Farbe"]')!.disabled).toBe(true);
  });

  it("leaves Enter and Escape in the connection label to the IME while composing (isComposing or keyCode 229, #2900)", async () => {
    const griff = box.querySelector('[data-verbindung="V2"] .brett-verbindung-griff')!;
    await act(async () => void griff.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    const eingabe = box.querySelector<HTMLInputElement>('[aria-label="Beschriftung der Verbindung"]')!;
    eingabe.value = "Entwurf";
    const fenster = vi.fn();
    window.addEventListener("keydown", fenster);
    try {
      for (const key of ["Enter", "Escape"]) {
        for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
          fenster.mockClear();
          const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...ime });
          await act(async () => void eingabe.dispatchEvent(e));
          expect(e.defaultPrevented).toBe(false);
          expect(box.contains(eingabe)).toBe(true);
          expect(eingabe.value).toBe("Entwurf");
          // A 229 key never left the field: Escape must not end the shell's focus mode.
          if ("keyCode" in ime) expect(fenster).not.toHaveBeenCalled();
        }
      }
    } finally {
      window.removeEventListener("keydown", fenster);
    }
    expect(aendern).not.toHaveBeenCalled();
    await act(async () => void eingabe.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" })));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "V2", felder: { text: "Entwurf" } });
  });

  it("leaves Enter and Escape in a text draft to the IME while composing (isComposing or keyCode 229, #2900)", async () => {
    await nimm("text");
    await act(async () => void raum().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 20 })));
    const feld = box.querySelector<HTMLTextAreaElement>("textarea.brett-eigen")!;
    feld.value = "Entwurf";
    const fenster = vi.fn();
    window.addEventListener("keydown", fenster);
    try {
      for (const key of ["Enter", "Escape"]) {
        for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
          fenster.mockClear();
          const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...ime });
          await act(async () => void feld.dispatchEvent(e));
          expect(e.defaultPrevented).toBe(false);
          expect(box.contains(feld)).toBe(true);
          if ("keyCode" in ime) expect(fenster).not.toHaveBeenCalled();
        }
      }
    } finally {
      window.removeEventListener("keydown", fenster);
    }
    expect(aendern).not.toHaveBeenCalled();
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(aendern).toHaveBeenLastCalledWith(expect.objectContaining({ art: "brett_lege", element: expect.objectContaining({ art: "text", text: "Entwurf" }) }));
  });

  it("cancels editing and returns keyboard focus to the board", async () => {
    const griff = box.querySelector('[data-verbindung="V2"] .brett-verbindung-griff')!;
    await act(async () => void griff.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    const eingabe = box.querySelector<HTMLInputElement>('[aria-label="Beschriftung der Verbindung"]')!;
    eingabe.value = "Entwurf";
    await act(async () => void eingabe.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })));
    expect(aendern).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(raum());
    expect(box.contains(eingabe)).toBe(false);
  });

  it("moves the route with a tile during the drag and restores it on cancel", async () => {
    const pfad = () => box.querySelector('[data-verbindung="V2"] path')!.getAttribute("d");
    const vorher = pfad();
    await zeiger(stueck("EIGEN"), "pointerdown", 10, 10);
    await zeiger(raum(), "pointermove", 150, 100);
    expect(pfad()).not.toBe(vorher);
    expect(aendern).not.toHaveBeenCalled();
    await zeiger(raum(), "pointercancel", 150, 100);
    expect(pfad()).toBe(vorher);
  });

  it("erases what he laid himself and his connections, not the tutor's", async () => {
    await nimm("radierer");
    await zeiger(stueck("EIGEN"), "pointerdown", 10);
    // Once, however long he rubs.
    await zeiger(stueck("EIGEN"), "pointermove", 12);
    await zeiger(box.querySelector('[data-verbindung="V2"]')!, "pointermove", 14);
    await zeiger(stueck(TITEL.id), "pointermove", 16);
    await zeiger(box.querySelector('[data-verbindung="V3"]')!, "pointermove", 18);
    expect(aendern.mock.calls.map((c) => c[0])).toEqual([
      { art: "brett_weg", wer: "ich", id: "EIGEN" },
      { art: "brett_weg", wer: "ich", id: "V2" },
    ]);
    await zeiger(stueck(TITEL.id), "pointerdown", 16);
    expect(box.querySelector('[role="status"].brett-hinweis')?.textContent).toContain("Tutor");
  });

  it("sets a formula in LaTeX where he clicks, and keeps one that cannot be set", async () => {
    await nimm("formel");
    await act(async () => void raum().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 20 })));
    const feld = () => box.querySelector<HTMLInputElement>(".brett-eigen");
    expect(feld()!.getAttribute("aria-label")).toBe("Eigene Formel in LaTeX");
    // One formula, then back to moving: a click beside it only lays it.
    expect(werkzeug.wahl()).toBe("schieben");
    feld()!.value = "\\frac{a}{b";
    await act(async () => feld()!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(aendern).not.toHaveBeenCalled();
    expect(feld()?.value).toBe("\\frac{a}{b");
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("lässt sich nicht setzen");
    feld()!.value = "\\frac{a}{b}";
    await act(async () => feld()!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(aendern.mock.calls[0][0]).toMatchObject({ art: "brett_lege", wer: "ich", element: { art: "formel", formel: "$\\frac{a}{b}$" } });
    expect(feld()).toBeNull();
  });

  it("keeps focus on an invalid formula draft after Enter and closes it reliably on Esc or board clear (#1760)", async () => {
    await nimm("formel");
    await act(async () => void raum().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 20 })));
    const feld = () => box.querySelector<HTMLInputElement>(".brett-eigen");
    feld()!.focus();
    feld()!.value = "\\frac{1";
    await act(async () => void feld()!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", cancelable: true })));
    expect(aendern).not.toHaveBeenCalled();
    expect(feld()?.value).toBe("\\frac{1");
    expect(document.activeElement).toBe(feld());
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("lässt sich nicht setzen");

    // Pressing Esc directly inside the invalid field cancels draft and alert and restores focus to .brett-raum.
    await act(async () => void feld()!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape", cancelable: true })));
    expect(feld()).toBeNull();
    expect(box.querySelector('[role="alert"]')).toBeNull();
    expect(document.activeElement).toBe(raum());

    // Pressing Esc on the board surface also cancels an unfocused invalid draft.
    await nimm("formel");
    await act(async () => void raum().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 20 })));
    feld()!.value = "\\frac{1";
    await act(async () => feld()!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(box.querySelector('[role="alert"]')).not.toBeNull();
    await act(async () => void raum().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape", cancelable: true })));
    expect(feld()).toBeNull();
    expect(box.querySelector('[role="alert"]')).toBeNull();

    // Emptying the board discards any open draft and error banner as well.
    await nimm("formel");
    await act(async () => void raum().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 20 })));
    feld()!.value = "\\frac{1";
    await act(async () => void feld()!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", cancelable: true })));
    expect(feld()).not.toBeNull();
    await act(async () => void document.dispatchEvent(new CustomEvent(BRETT_GELEERT, { detail: STAND.id })));
    expect(feld()).toBeNull();
    expect(box.querySelector('[role="alert"]')).toBeNull();
  });

  it("writes a text where he clicks with the text tool", async () => {
    await nimm("text");
    await act(async () => void raum().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 20 })));
    const feld = box.querySelector<HTMLTextAreaElement>(".brett-eigen")!;
    expect(feld.getAttribute("aria-label")).toBe("Eigener Text");
    feld.value = "Notiz";
    await act(async () => feld.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(aendern.mock.calls[0][0]).toMatchObject({ art: "brett_lege", element: { art: "text", text: "Notiz" } });
  });

  it("circles a place with Zeigen: logged, and put before his question to the tutor", async () => {
    const vorgelegt: [string, string | undefined][] = [];
    hoereVorlagen((t, k) => vorgelegt.push([t, k]));
    await nimm("zeigen");
    // The test DOM has no layout: every tile measures as a point at the origin of the world.
    const welt = box.querySelector<HTMLElement>(".brett-welt")!.style.transform;
    const [x, y] = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(welt)!.slice(1).map(Number);
    await zeiger(raum(), "pointerdown", x - 5, y - 5);
    await zeiger(raum(), "pointermove", x + 5, y - 5);
    await zeiger(raum(), "pointermove", x + 5, y + 5);
    await zeiger(raum(), "pointerup", x - 5, y + 5);
    // The topmost tile under the circle.
    expect(protokoll).toHaveBeenCalledWith("wb_protokoll", { ereignis: { art: "wb_gezeigt", brett: STAND.id, wer: "ich", stelle: { kachel: "STRICH" } } });
    expect(vorgelegt).toEqual([["Zu „Strich“: ", "STRICH"]]);
    expect(aendern).not.toHaveBeenCalled();
    // His circle stays for a moment and fades.
    expect(box.querySelector(".brett-spur.verblasst")).not.toBeNull();
  });
});

// Test findings 3 and 5 (0.6): what could not be moved, and tiles lying on each other.
describe("Schieben und Platz der Kacheln (Testbefunde 3 und 5)", () => {
  const dreid: BrettLiegend = { art: "dreid", id: "D1", x: 10, y: 10, b: 40, h: 40, titel: "Feld", pfeile: [{ von: [0, 0, 0], nach: [0, 0, 1] }], wer: "tutor" };
  const aus: BrettLiegend = { art: "ausschnitt", id: "A1", quelle: "skript.pdf", seite: 42, bereich: { x: 0, y: 0, b: 1, h: 0.2 }, text: "Formel", x: 60, y: 10, b: 40, h: 20, wer: "tutor" };
  const leer: BrettStand = { ...BEISPIEL, elemente: [], verbindungen: [], schritte: [] };
  let box: HTMLDivElement;
  let root: Root;
  const aendern = vi.fn(async (_e: Record<string, unknown>) => leer);
  beforeEach(() => {
    aendern.mockClear();
    werkzeug.setze("schieben");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });
  const zeige = (elemente: BrettLiegend[]) => act(async () => root.render(<BrettAbspielen stand={{ ...leer, elemente }} aendern={aendern} />));
  const zeiger = (ziel: Element, typ: string, x: number, y = 0) =>
    act(async () => void ziel.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y })));
  const stueck = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const zoom = () => Number(/scale\(([^)]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)![1]);
  const zieh = async (ziel: Element, einheiten: number) => {
    const k = zoom();
    await zeiger(ziel, "pointerdown", 10);
    await zeiger(ziel, "pointermove", 10 + einheiten * 10 * k);
    await zeiger(ziel, "pointerup", 10 + einheiten * 10 * k);
  };

  it("moves a 3D tile by its title and a PDF cut-out as a whole", async () => {
    await zeige([dreid, aus]);
    // The 3D tile loads three.js on demand.
    await act(() => vi.dynamicImportSettled());
    await zieh(stueck("D1").querySelector(".brett-dreid-titel")!, 5);
    await zieh(stueck("A1"), 3);
    expect(aendern.mock.calls.map((c) => c[0])).toEqual([
      { art: "brett_aendere", wer: "ich", id: "D1", felder: { x: 15, y: 10 } },
      { art: "brett_aendere", wer: "ich", id: "A1", felder: { x: 63, y: 10 } },
    ]);
  });

  it("resizes a PDF cut-out by its corner, with one brett_aendere on release (T2, F38)", async () => {
    await zeige([aus]);
    const ecke = stueck("A1").querySelector(".brett-ausschnitt-groesse")!;
    const k = zoom();
    await zeiger(ecke, "pointerdown", 10);
    await zeiger(ecke, "pointermove", 10 + 200 * k);
    // Shown at the new size while he drags, written only when he lets go.
    expect(stueck("A1").style.width).toBe("600px");
    expect(aendern).not.toHaveBeenCalled();
    await zeiger(ecke, "pointerup", 10 + 200 * k);
    expect(aendern.mock.calls.map((c) => c[0])).toEqual([{ art: "brett_aendere", wer: "ich", id: "A1", felder: { b: 60, h: 28 } }]);
  });

  it("pushes a tile down that the tutor laid onto another, and moves it from where it is shown", async () => {
    // happy-dom has no layout: every tile measures 300 × 200 px at its style's place.
    const zahl = (n: HTMLElement, k: "left" | "top") => parseFloat(n.style[k]) || 0;
    const eigenschaften = { offsetLeft: (n: HTMLElement) => zahl(n, "left"), offsetTop: (n: HTMLElement) => zahl(n, "top"), offsetWidth: () => 300, offsetHeight: () => 200 };
    const vorher = Object.keys(eigenschaften).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eigenschaften)) {
      Object.defineProperty(HTMLElement.prototype, k, {
        configurable: true,
        get(this: HTMLElement) {
          return f(this);
        },
      });
    }
    try {
      const text = (id: string, y: number, wer: "tutor" | "ich" = "tutor"): BrettLiegend => ({ art: "text", id, text: id, x: 0, y, wer });
      // T2 lies in the middle of T1 (as the tutor's text on his calculation); his own note stays.
      await zeige([text("T1", 0), text("T2", 10), text("MEINS", 12, "ich")]);
      expect(stueck("T1").style.top).toBe("0px");
      expect(stueck("T2").style.top).toBe("240px");
      expect(stueck("MEINS").style.top).toBe("120px");
      // Dragged two units to the right: the log gets the place he saw it at.
      await zieh(stueck("T2"), 2);
      expect(aendern.mock.calls[0][0]).toEqual({ art: "brett_aendere", wer: "ich", id: "T2", felder: { x: 2, y: 24 } });
    } finally {
      for (const [k, d] of vorher) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("keeps the button at the tile's corner while the tile is dragged (L12)", async () => {
    // happy-dom has no layout: every tile measures 300 × 200 px at its style's place.
    const zahl = (n: HTMLElement, k: "left" | "top") => parseFloat(n.style[k]) || 0;
    const eigenschaften = { offsetLeft: (n: HTMLElement) => zahl(n, "left"), offsetTop: (n: HTMLElement) => zahl(n, "top"), offsetWidth: () => 300, offsetHeight: () => 200 };
    const vorher = Object.keys(eigenschaften).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eigenschaften)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    const weg = fuelle("kachel", ({ el }) => <b className="probe-kachel">{el.id}</b>);
    try {
      await zeige([{ art: "text", id: "T1", text: "T1", x: 0, y: 0, wer: "ich" }]);
      const k = zoom();
      await zeiger(stueck("T1"), "pointerdown", 10);
      await zeiger(stueck("T1"), "pointerup", 10);
      const platz = () => box.querySelector<HTMLElement>('.brett-kachel-platz[data-fuer="T1"]')!;
      const vorn = parseFloat(platz().style.left);
      await zeiger(stueck("T1"), "pointerdown", 10);
      await zeiger(stueck("T1"), "pointermove", 10 + 5 * 10 * k);
      // Still held: the button went along with the tile (it lagged and jumped on release).
      expect(parseFloat(platz().style.left)).toBe(vorn + 50);
      await zeiger(stueck("T1"), "pointerup", 10 + 5 * 10 * k);
    } finally {
      weg();
      for (const [k, d] of vorher) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("keeps room for all lines of a calculation still playing and reports what it shows to the core (R4)", async () => {
    // happy-dom has no layout: every tile and every line measures 300 × 200 px at its style's place, a calculation 200 px a line.
    const zahl = (n: HTMLElement, k: "left" | "top") => parseFloat(n.style[k]) || 0;
    const eigenschaften = { offsetLeft: (n: HTMLElement) => zahl(n, "left"), offsetTop: (n: HTMLElement) => zahl(n, "top"), offsetWidth: () => 300, offsetHeight: (n: HTMLElement) => 200 * Math.max(1, n.querySelectorAll("[data-zeile]").length) };
    const vorher = Object.keys(eigenschaften).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eigenschaften)) {
      Object.defineProperty(HTMLElement.prototype, k, {
        configurable: true,
        get(this: HTMLElement) {
          return f(this);
        },
      });
    }
    const zeile = { links: "$E$", rechts: "$1$" };
    const rechnung = (n: number): BrettLiegend => ({ art: "rechnung", id: "R1", x: 0, y: 0, zeilen: Array(n).fill(zeile), wer: "tutor" });
    // Laid after the calculation, below its first line but in the room of its third.
    const text: BrettLiegend = { art: "text", id: "T1", text: "Merksatz", x: 0, y: 25, wer: "tutor" };
    const ganz: BrettStand = { ...leer, elemente: [rechnung(3), text] };
    const teil: BrettStand = { ...ganz, elemente: [rechnung(1), text] };
    meldeBuehne({ art: "brett", brett: leer.id, titel: "Brett" });
    meldeBrett(leer.id, { id: leer.id, schritt: null, schritte: 0 });
    try {
      // One of three lines shown: the text goes below all three at once, not line by line.
      await act(async () => root.render(<BrettFlaeche stand={teil} ganz={ganz} />));
      expect(stueck("T1").style.top).toBe("640px");
      expect(appZustand().brett?.kisten).toEqual({ R1: [0, 0, 30, 60], T1: [0, 64, 30, 20] });
      // All lines there: the same place, nothing jumped.
      await act(async () => root.render(<BrettFlaeche stand={ganz} ganz={ganz} />));
      expect(stueck("T1").style.top).toBe("640px");
      // Gone from the screen: the core guesses again.
      await act(async () => root.render(<></>));
      expect(appZustand().brett?.kisten).toBeUndefined();
    } finally {
      meldeBuehne(null);
      meldeBrett(leer.id, null);
      for (const [k, d] of vorher) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });
});

describe("Text auf einer Verbindung (0.8.9, Punkt 5)", () => {
  const v = { id: "v1", text: "Quelle" } as BrettVerbindung;

  it("writes the label, trims it and cuts it at 200 characters", () => {
    expect(verbindungsText({ id: "v1" } as BrettVerbindung, "  Blatt 3  ")).toEqual({ art: "brett_aendere", wer: "ich", id: "v1", felder: { text: "Blatt 3" } });
    const lang = verbindungsText({ id: "v1" } as BrettVerbindung, "ä".repeat(250));
    expect([...String((lang as { felder: { text: string } }).felder.text)]).toHaveLength(200);
  });

  it("removes the label with null and does nothing when it stays", () => {
    expect(verbindungsText(v, "  ")).toEqual({ art: "brett_aendere", wer: "ich", id: "v1", felder: { text: null } });
    expect(verbindungsText(v, "Quelle")).toBeNull();
    expect(verbindungsText({ id: "v1" } as BrettVerbindung, "")).toBeNull();
  });
});

describe("Whiteboard leeren (WB1)", () => {
  const stand = {
    id: "B", titel: "t", fremde: [], gemeldet: [], schritte: [],
    elemente: [
      { art: "text", id: "a", text: "x", x: 0, y: 0, wer: "tutor", schritt: 1 },
      { art: "text", id: "b", text: "y", x: 1, y: 1, wer: "ich" },
    ],
    verbindungen: [{ id: "v", von: "a", nach: "b", wer: "ich" }],
  } as unknown as BrettStand;
  let n = 0;
  const neueId = () => `N${++n}`;

  it("takes every tile away once and gives back tiles in order, then each connection once", () => {
    const p = leeren(stand, neueId)!;
    expect(p.ereignisse).toEqual([
      { art: "brett_weg", wer: "ich", id: "a" },
      { art: "brett_weg", wer: "ich", id: "b" },
    ]);
    const z = p.gegenteil.zurueck;
    expect(z.map((e) => e.art)).toEqual(["brett_lege", "brett_lege", "brett_verbinde"]);
    const [la, lb, v] = z as { element?: { id: string }; von?: string; nach?: string }[];
    expect([v.von, v.nach]).toEqual([la.element!.id, lb.element!.id]);
    expect(p.gegenteil.ersetzt!.map(([alt]) => alt)).toEqual(["a", "b", "v"]);
  });

  it("does nothing on an empty board", () => {
    expect(leeren({ ...stand, elemente: [], verbindungen: [] }, neueId)).toBeNull();
  });
});

describe("Rückgängig über die Sitzung hinaus (WB1b)", () => {
  const weg = (id: string) => ({ art: "brett_weg", wer: "ich", id });
  const zeilen = (art: string) => protokoll.mock.calls.filter((c) => c[0] === "wb_protokoll" && (c[1] as { ereignis: { art: string } }).ereignis.art === art).map((c) => (c[1] as { ereignis: Record<string, unknown> }).ereignis);

  beforeEach(() => {
    werkzeug.leere();
    protokoll.mockReset().mockImplementation(async () => null);
  });

  it("writes a move with all its tiles as one line, and its taking back as one line", async () => {
    werkzeug.merke("B1", { zurueck: [weg("A"), weg("B"), weg("C")] });
    await vi.waitFor(() => expect(zeilen("wb_zug")).toHaveLength(1));
    const z = zeilen("wb_zug")[0];
    expect(z).toMatchObject({ brett: "B1", zurueck: [weg("A"), weg("B"), weg("C")] });
    const schreiben = vi.fn(async () => null);
    await werkzeug.zurueck("B1", schreiben);
    expect(schreiben).toHaveBeenCalledTimes(3);
    await vi.waitFor(() => expect(zeilen("wb_zug_zurueck")).toEqual([{ art: "wb_zug_zurueck", brett: "B1", zug: z.zug }]));
  });

  it("reads the saved moves of an earlier session once and puts them before the new ones", async () => {
    protokoll.mockImplementation(async (befehl: string) =>
      befehl === "wb_zuege" ? [{ zug: "Z1", zurueck: [weg("A")], ersetzt: [["OLD", "NEW"]] }] : null,
    );
    expect(werkzeug.tiefe("B2")).toBe(0);
    await werkzeug.lade("B2");
    await werkzeug.lade("B2");
    expect(protokoll.mock.calls.filter((c) => c[0] === "wb_zuege")).toHaveLength(1);
    expect(werkzeug.tiefe("B2")).toBe(1);
    const schreiben = vi.fn(async () => null);
    await werkzeug.zurueck("B2", schreiben);
    expect(schreiben).toHaveBeenCalledWith(weg("A"));
    expect(werkzeug.tiefe("B2")).toBe(0);
  });

  it("keeps the undo step on failed write and serializes concurrent Ctrl+Z", async () => {
    werkzeug.merke("B", { zurueck: [{ art: "brett_weg", wer: "ich", id: "A" }] });
    await expect(werkzeug.zurueck("B", async () => Promise.reject("gesperrt"))).rejects.toBe("gesperrt");
    expect(werkzeug.tiefe("B")).toBe(1);

    let los!: () => void;
    const geschrieben: unknown[] = [];
    werkzeug.merke("B", { zurueck: [{ art: "brett_weg", wer: "ich", id: "B1" }, { art: "brett_weg", wer: "ich", id: "B2" }] });
    const erster = werkzeug.zurueck("B", async (e) => {
      geschrieben.push(e);
      if (geschrieben.length === 1) await new Promise<void>((r) => (los = r));
    });
    await werkzeug.zurueck("B", async (e) => void geschrieben.push(e));
    expect(geschrieben).toHaveLength(1);
    los();
    await erster;
    expect(geschrieben.map((e) => (e as { id: string }).id)).toEqual(["B1", "B2"]);
    expect(werkzeug.tiefe("B")).toBe(1);
  });

  it("gegenteilAlle deduplicates connections between tiles deleted together and maps both endpoint IDs", () => {
    const s: BrettStand = {
      id: "B",
      titel: "T",
      elemente: [
        { art: "text", id: "A", text: "eins", wer: "ich", x: 0, y: 0 },
        { art: "text", id: "B", text: "zwei", wer: "ich", x: 10, y: 0 },
      ],
      fremde: [],
      verbindungen: [{ id: "V1", von: "A", nach: "B", wer: "ich" }],
      schritte: [],
      gemeldet: [],
    };
    let n = 0;
    const g = gegenteilAlle(
      [{ art: "brett_weg", wer: "ich", id: "A" }, { art: "brett_weg", wer: "ich", id: "B" }],
      s,
      () => `N${++n}`,
    )!;
    expect(g.zurueck.map((e) => e.art)).toEqual(["brett_lege", "brett_lege", "brett_verbinde"]);
    expect(g.zurueck[2]).toMatchObject({ art: "brett_verbinde", von: "N1", nach: "N2" });
  });

  it("FL10A: attaches recording timestamp to pen strokes and omits it when paused", () => {
    expect(strich([[10, 20]], "S1", { tonspur_id: "01VO", audio_ms: 0 })).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "strich", id: "S1", punkte: [[1, 2]], tonspur_id: "01VO", audio_ms: 0 },
    });
    expect(strich([[10, 20]], "S2")).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "strich", id: "S2", punkte: [[1, 2]] },
    });
  });

  it("FL10A: records strokes during live lecture and jumps to exact audio_ms on tap", async () => {
    const zustand = vi.spyOn(vorlesungAufnahme, "zustand");
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    const aendern = vi.fn(async (_e: unknown) => null);
    const gespielt: Array<{ url: string; currentTime: number }> = [];
    const spieler = (url: string): Spieler => {
      const s: Spieler = {
        src: url,
        currentTime: 0,
        play: vi.fn(async () => {
          gespielt.push({ url, currentTime: s.currentTime });
        }),
        pause: vi.fn(),
        addEventListener: vi.fn(),
      };
      return s;
    };
    const zeiger = (el: Element, typ: string, x: number, y: number, extra: PointerEventInit = {}) =>
      act(async () =>
        void el.dispatchEvent(
          new PointerEvent(typ, { bubbles: true, cancelable: true, button: 0, buttons: typ === "pointerup" ? 0 : 1, pointerId: 1, clientX: x, clientY: y, ...extra }),
        ),
      );
    const mitTon: BrettStand = {
      ...STAND,
      elemente: [
        ...STAND.elemente,
        { art: "strich", id: "TON1", punkte: [[10, 10], [20, 10]], wer: "ich", tonspur_id: "01VO", audio_ms: 61250 },
      ],
    };
    try {
      zustand.mockReturnValue({
        stand: { id: "01VO", titel: "VO 01", sekunden: 12, audio_ms: 12450, pausiert: false, abgebrochen: false },
        angefangene: [],
        meldung: null,
        marker: [],
        fenster: false,
      });
      await act(async () => root.render(<BrettFlaeche stand={mitTon} aendern={aendern} spieler={spieler} />));
      const raum = box.querySelector<HTMLElement>(".brett-raum")!;
      // Drawing while recording attaches exact tonspur_id and audio_ms.
      await act(async () => werkzeug.setze("stift"));
      await zeiger(raum, "pointerdown", 100, 100);
      await zeiger(raum, "pointermove", 140, 100);
      await zeiger(raum, "pointerup", 140, 100);
      expect(aendern).toHaveBeenLastCalledWith(
        expect.objectContaining({
          art: "brett_lege",
          element: expect.objectContaining({ art: "strich", tonspur_id: "01VO", audio_ms: 12450 }),
        }),
      );
      // Drawing while paused attaches neither field.
      zustand.mockReturnValue({
        stand: { id: "01VO", titel: "VO 01", sekunden: 12, audio_ms: 12450, pausiert: true, abgebrochen: false },
        angefangene: [],
        meldung: null,
        marker: [],
        fenster: false,
      });
      await zeiger(raum, "pointerdown", 100, 120);
      await zeiger(raum, "pointermove", 140, 120);
      await zeiger(raum, "pointerup", 140, 120);
      const pausiertEl = (aendern.mock.calls.at(-1)![0] as unknown as { element: Record<string, unknown> }).element;
      expect(pausiertEl).not.toHaveProperty("tonspur_id");
      expect(pausiertEl).not.toHaveProperty("audio_ms");

      // Tapping a linked stroke (even read-only!) resolves via brett_tonstelle and jumps to exact ms.
      await act(async () => werkzeug.setze("schieben"));
      zustand.mockReturnValue({ stand: null, angefangene: [], meldung: null, marker: [], fenster: false });
      protokoll.mockImplementation(async (befehl: string) => {
        if (befehl === "brett_tonstelle") return { tonspur_id: "01VO", audio_ms: 61250 };
        if (befehl === "vorlesung_stelle") return { pfad: "/tmp/01VO.flac", von: 31, bis: 121 };
        return null;
      });
      await act(async () => root.render(<BrettFlaeche stand={mitTon} spieler={spieler} />));
      const griff = box.querySelector('[data-id="TON1"] .brett-strich-griff')!;
      await zeiger(griff, "pointerdown", 150, 100);
      await zeiger(griff, "pointerup", 150, 100);
      expect(protokoll).toHaveBeenCalledWith("brett_tonstelle", expect.objectContaining({ id: mitTon.id }));
      expect(protokoll).toHaveBeenCalledWith("vorlesung_stelle", { id: "01VO", sekunde: 61 });
      expect(gespielt).toEqual([{ url: "asset:///tmp/01VO.flac", currentTime: 61.25 }]);

      // Dragging a linked stroke does not trigger playback.
      gespielt.length = 0;
      protokoll.mockClear();
      await zeiger(griff, "pointerdown", 150, 100);
      await zeiger(griff, "pointerup", 180, 100);
      expect(protokoll).not.toHaveBeenCalledWith("brett_tonstelle", expect.anything());
      expect(gespielt).toHaveLength(0);

      // Deleted recording shows clear notice.
      protokoll.mockImplementation(async (befehl: string) => {
        if (befehl === "brett_tonstelle") return { tonspur_id: "01VO", audio_ms: 61250 };
        if (befehl === "vorlesung_stelle") return null;
        return null;
      });
      await zeiger(griff, "pointerdown", 150, 100);
      await zeiger(griff, "pointerup", 150, 100);
      expect(box.textContent).toContain("Der Ton dieser Vorlesung ist gelöscht.");
    } finally {
      act(() => werkzeug.setze("schieben"));
      zustand.mockRestore();
      act(() => root.unmount());
      box.remove();
    }
  });
});
