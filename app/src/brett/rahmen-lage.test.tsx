// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettAbspielen } from "./BrettAbspielen";
import { gezogen, griffe } from "./stand";
import { werkzeug } from "./werkzeug";
import { setzeTutorAnfragenZurueck } from "../tutor/anfrage";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

const protokoll = vi.hoisted(() => vi.fn(async (_befehl: string, _a?: unknown) => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke: protokoll }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// the user's test of 29. 11. (card #920, R3): the frame of the chosen tile stood off it, the bar lay in
// a sketch, his text had no frame, and no tile could be made larger or smaller.
const EIGEN: BrettLiegend = { art: "text", id: "EIGEN", text: "hANS", wer: "ich", x: 3, y: 4 };
const MERKSATZ: BrettLiegend = { art: "text", id: "MERK", text: "Ladung gibt es nur als Vielfaches von $e$", wer: "tutor", x: 60, y: 4 };
const GRAPH: BrettLiegend = {
  art: "graph",
  id: "GRAPH",
  x: 40,
  y: 40,
  b: 30,
  h: 20,
  funktionen: [{ ausdruck: "x" }],
  x_achse: { von: 0, bis: 1 },
  y_achse: { von: 0, bis: 1 },
  wer: "tutor",
};
const SKIZZE: BrettLiegend = { art: "pfad", id: "SKIZZE", x: 0, y: 100, b: 30, h: 20, d: "M0 0 L100 100", wer: "tutor" };
const LABEL: BrettLiegend = { art: "text", id: "LABEL", text: "Elektron $-e$", wer: "tutor", x: 5, y: 105 };
const STAND: BrettStand = { id: "01M75B37ZQ8M2XKD3T1F4HVP6C", titel: "Probe", elemente: [EIGEN, MERKSATZ, GRAPH], verbindungen: [], fremde: [], schritte: [], gemeldet: [] };

describe("Rahmen, Leiste und Größe der gewählten Kachel (0.8.9, R3)", () => {
  let box: HTMLDivElement;
  let root: Root;
  let vorher: (readonly [string, PropertyDescriptor | undefined])[];
  const aendern = vi.fn(async (_e: Record<string, unknown>) => STAND);
  const zeige = (stand: BrettStand) => act(async () => root.render(<BrettAbspielen stand={stand} aendern={aendern} />));
  beforeEach(async () => {
    // happy-dom has no layout: every tile measures at its style's place and size, 300 × 200 px without one.
    const zahl = (n: HTMLElement, k: "left" | "top" | "width" | "height") => parseFloat(n.style[k]) || 0;
    const masse = { offsetLeft: (n: HTMLElement) => zahl(n, "left"), offsetTop: (n: HTMLElement) => zahl(n, "top"), offsetWidth: (n: HTMLElement) => zahl(n, "width") || 300, offsetHeight: (n: HTMLElement) => zahl(n, "height") || 200 };
    vorher = Object.keys(masse).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(masse)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    aendern.mockClear();
    werkzeug.leere();
    werkzeug.setze("schieben");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    await zeige(STAND);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    setzeTutorAnfragenZurueck();
    for (const [k, d] of vorher) {
      if (d) Object.defineProperty(HTMLElement.prototype, k, d);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
    }
  });
  const zeiger = (ziel: Element, typ: string, x: number, y: number) =>
    act(async () => void ziel.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y })));
  const tippe = async (ziel: Element) => {
    await zeiger(ziel, "pointerdown", 10, 10);
    await zeiger(ziel, "pointerup", 11, 10);
  };
  const raum = () => box.querySelector<HTMLElement>(".brett-raum")!;
  const stueck = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const rahmen = (id: string) => box.querySelector<HTMLElement>(`.kachel-rahmen.gewaehlt[data-fuer="${id}"]`)!;
  const leiste = () => box.querySelector<HTMLElement>(".kachel-leiste")!;
  const kamera = () => /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!.slice(1).map(Number);
  const zieh = async (von: Element, dx: number, dy: number) => {
    await zeiger(von, "pointerdown", 100, 100);
    await zeiger(raum(), "pointermove", 100 + dx, 100 + dy);
    await zeiger(raum(), "pointerup", 100 + dx, 100 + dy);
  };

  it("keeps frame and bar on a tile after he dragged it, at a zoom other than 100 % (point 1)", async () => {
    const [, , k] = kamera();
    expect(k).not.toBe(1);
    for (const [el, nach] of [[EIGEN, [8, 7]], [MERKSATZ, [44, 7]]] as const) {
      await tippe(stueck(el.id));
      // 50 and 30 world pixels on screen at this zoom: whole units, as written.
      await zieh(stueck(el.id), (nach[0] - el.x) * 10 * k, (nach[1] - el.y) * 10 * k);
      expect(aendern.mock.calls.at(-1)![0]).toEqual({ art: "brett_aendere", wer: "ich", id: el.id, felder: { x: nach[0], y: nach[1] } });
      // The core answers with the moved tile: frame and bar stand where it is now, not off by the drag.
      await zeige({ ...STAND, elemente: STAND.elemente.map((e) => (e.id === el.id ? { ...e, x: nach[0], y: nach[1] } : e)) });
      expect(stueck(el.id).style.left).toBe(`${nach[0] * 10}px`);
      expect([rahmen(el.id).style.left, rahmen(el.id).style.top]).toEqual([`${nach[0] * 10}px`, `${nach[1] * 10}px`]);
      const [x, y, k2] = kamera();
      expect(parseFloat(leiste().style.left)).toBeCloseTo((nach[0] * 10 + 150) * k2 + x);
      expect(parseFloat(leiste().style.top)).toBeCloseTo(nach[1] * 10 * k2 + y);
    }
  });

  it("puts the bar of a label above its sketch, not over the drawing (point 2)", async () => {
    await zeige({ ...STAND, elemente: [SKIZZE, LABEL] });
    await tippe(stueck("LABEL"));
    const [x, y, k] = kamera();
    // Sketch 0,1000 and label 50,1050, each 300 × 200: the frame starts 30 px above the sketch.
    expect(parseFloat(leiste().style.top)).toBeCloseTo((1000 - 30) * k + y);
    expect(parseFloat(leiste().style.left)).toBeCloseTo((50 + 150) * k + x);
  });

  it("gives his own text a thin frame, the tutor's text none of its own (point 3)", () => {
    expect(stueck("EIGEN").classList.contains("brett-eigen-text")).toBe(true);
    expect(stueck("MERK").classList.contains("brett-eigen-text")).toBe(false);
  });

  it("resizes the chosen tile at its corners and sides and writes it once on release (point 4)", async () => {
    await tippe(stueck("GRAPH"));
    const griff = (s: string) => box.querySelector<HTMLElement>(`[data-ziehe="${s}"]`)!;
    expect([...box.querySelectorAll<HTMLElement>("[data-ziehe]")].map((g) => g.dataset.ziehe).sort()).toEqual(["e", "n", "ne", "nw", "s", "se", "sw", "w"]);
    const [, , k] = kamera();
    await zeiger(griff("se"), "pointerdown", 100, 100);
    await zeiger(raum(), "pointermove", 100 + 50 * k, 100 + 30 * k);
    // While he drags, the tile shows its new size; nothing is written yet.
    expect(stueck("GRAPH").style.width).toBe("350px");
    expect(aendern).not.toHaveBeenCalled();
    await zeiger(raum(), "pointerup", 100 + 50 * k, 100 + 30 * k);
    expect(aendern.mock.calls.map((c) => c[0])).toEqual([{ art: "brett_aendere", wer: "ich", id: "GRAPH", felder: { b: 35, h: 23 } }]);
    // A restart is the state from the core again: the tile keeps its size, the frame takes it.
    const gross = { ...STAND, elemente: STAND.elemente.map((e) => (e.id === "GRAPH" ? { ...e, b: 35, h: 23 } : e)) };
    await zeige(gross);
    expect([stueck("GRAPH").style.width, stueck("GRAPH").style.height]).toEqual(["350px", "230px"]);
    // Measured without the drag it was drawn with until then (review of PR #941, Muss 1).
    expect([rahmen("GRAPH").style.width, rahmen("GRAPH").style.height]).toEqual(["350px", "230px"]);
    // From the top left corner the opposite corner stays.
    await zieh(griff("nw"), -20 * k, -10 * k);
    expect(aendern.mock.calls.at(-1)![0]).toEqual({ art: "brett_aendere", wer: "ich", id: "GRAPH", felder: { x: 38, y: 39, b: 37, h: 24 } });
    expect(werkzeug.tiefe(STAND.id)).toBe(2);
  });

  it("sizes a text, his own and the tutor's, at its sides only: it has a width and no height", async () => {
    const [, , k] = kamera();
    const griff = (s: string) => box.querySelector<HTMLElement>(`[data-ziehe="${s}"]`)!;
    for (const el of [EIGEN, MERKSATZ]) {
      await tippe(stueck(el.id));
      expect([...box.querySelectorAll<HTMLElement>("[data-ziehe]")].map((g) => g.dataset.ziehe).sort()).toEqual(["e", "w"]);
      // No width written: it starts from the 300 px it is drawn with.
      await zeiger(griff("e"), "pointerdown", 100, 100);
      await zeiger(raum(), "pointermove", 100 + 50 * k, 100);
      expect(stueck(el.id).style.width).toBe("350px");
      await zeiger(raum(), "pointerup", 100 + 50 * k, 100);
      expect(aendern.mock.calls.at(-1)![0]).toEqual({ art: "brett_aendere", wer: "ich", id: el.id, felder: { b: 35 } });
      await zieh(griff("w"), 20 * k, 0);
      expect(aendern.mock.calls.at(-1)![0]).toEqual({ art: "brett_aendere", wer: "ich", id: el.id, felder: { x: el.x + 2, b: 28 } });
      // After the core's answer the frame is the text's new width at its new place.
      await zeige({ ...STAND, elemente: STAND.elemente.map((e) => (e.id === el.id ? { ...e, x: el.x + 2, b: 28 } : e)) });
      expect([rahmen(el.id).style.left, rahmen(el.id).style.width]).toEqual([`${(el.x + 2) * 10}px`, "280px"]);
      await zeige(STAND);
    }
  });

  it("sizes a text without a width from its content, not its padding and border (review of #941, Muss 1)", async () => {
    // As in brett.css: the content width is the written `b`, padding and border come on top of it.
    const stil = document.createElement("style");
    stil.textContent = ".brett-eigen-text { padding: 0 4px; border: 1px solid } .brett-gerahmt { padding: 0 14px; border: 1px solid }";
    document.head.appendChild(stil);
    const breit = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth")!;
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get(this: HTMLElement) {
        const s = getComputedStyle(this);
        return breit.get!.call(this) + ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"].reduce((a, k) => a + (parseFloat(s[k as "paddingLeft"]) || 0), 0);
      },
    });
    try {
      // Measured anew with the frame: fresh tiles, as after a restart.
      await zeige({ ...STAND, elemente: STAND.elemente.map((e) => ({ ...e })) });
      const [, , k] = kamera();
      const griff = (s: string) => box.querySelector<HTMLElement>(`[data-ziehe="${s}"]`)!;
      for (const el of [EIGEN, MERKSATZ]) {
        await tippe(stueck(el.id));
        // 300 px of content: one unit in is 29, whatever the frame around it.
        await zieh(griff("e"), -10 * k, 0);
        expect(aendern.mock.calls.at(-1)![0]).toEqual({ art: "brett_aendere", wer: "ich", id: el.id, felder: { b: 29 } });
        // One unit out on the left: the right edge stays at x + 30.
        await zieh(griff("w"), -10 * k, 0);
        expect(aendern.mock.calls.at(-1)![0]).toEqual({ art: "brett_aendere", wer: "ich", id: el.id, felder: { x: el.x - 1, b: 31 } });
      }
    } finally {
      Object.defineProperty(HTMLElement.prototype, "offsetWidth", breit);
      stil.remove();
    }
  });

  it("drags whole units, keeps the opposite side and never goes below four units", () => {
    const k = { x: 10, y: 10, b: 20, h: 10 };
    expect(gezogen(k, "e", 54, 0)).toEqual({ x: 10, y: 10, b: 25, h: 10 });
    expect(gezogen(k, "n", 0, 30)).toEqual({ x: 10, y: 13, b: 20, h: 7 });
    expect(gezogen(k, "sw", 500, 500)).toEqual({ x: 26, y: 10, b: 4, h: 60 });
    expect(gezogen(k, "nw", 0, 500)).toEqual({ x: 10, y: 16, b: 20, h: 4 });
    // A calculation has only a width: its sides size it, nothing else.
    expect(griffe({ art: "rechnung", id: "R", x: 0, y: 0, zeilen: [], wer: "tutor" } as unknown as BrettLiegend)).toEqual(["e", "w"]);
    expect(gezogen({ x: 0, y: 0, b: 40 }, "e", 100, 100)).toEqual({ x: 0, y: 0, b: 50 });
  });
});
