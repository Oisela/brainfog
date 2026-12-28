// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BrettFlaeche } from "./BrettFlaeche";
import { KACHEL_FAHREN } from "./geometrie";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// #3107: „Zum Tutor“ and „Zum Schritt (Z)“ land on one place and stay there; nothing that runs after them
// (a re-measure, a resize of the tutor bar) pulls the view somewhere else.
describe("Zum Tutor / Zum Schritt (#3107)", () => {
  let box: HTMLDivElement;
  let root: Root;
  const alt: [string, PropertyDescriptor | undefined][] = [];
  const origRO = globalThis.ResizeObserver;
  let groesser: ResizeObserverCallback[] = [];

  beforeEach(() => {
    // Every tile 200 × 100 px at its `left`/`top`; the view falls back to 800 × 600.
    const eig: Record<string, (n: HTMLElement) => number> = {
      offsetLeft: (n) => parseFloat(n.style.left) || 0,
      offsetTop: (n) => parseFloat(n.style.top) || 0,
      offsetWidth: () => 200,
      offsetHeight: () => 100,
    };
    for (const [k, f] of Object.entries(eig)) {
      alt.push([k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)]);
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    groesser = [];
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        groesser.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    globalThis.ResizeObserver = origRO;
    for (const [k, d] of alt.splice(0)) {
      if (d) Object.defineProperty(HTMLElement.prototype, k, d);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
    }
  });

  const kamera = () => {
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!;
    return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
  };
  const knopf = (text: string) => [...box.querySelectorAll("button")].find((b) => b.textContent?.includes(text) || b.title.includes(text));
  const wegScrollen = () =>
    act(async () => {
      box.querySelector(".brett-raum")!.dispatchEvent(new WheelEvent("wheel", { deltaX: 900, deltaY: 300, bubbles: true, cancelable: true }));
    });
  const groesseAendern = () =>
    act(async () => {
      for (const cb of groesser) cb([], {} as ResizeObserver);
    });

  it("„Zum Schritt“ centers his tile and stays there when the board measures again", async () => {
    const k1: BrettLiegend = { art: "text", id: "K1", text: "Schritt", x: 10, y: 10, wer: "tutor" };
    const k2: BrettLiegend = { art: "text", id: "K2", text: "Weiter weg", x: 60, y: 10, wer: "tutor" };
    const stand: BrettStand = { id: "ZS3107", titel: "Block", elemente: [k1, k2], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    const blick = { id: "K1", schritt: "BL1:1", gruppe: ["K1", "K2"] };
    await act(async () => root.render(<BrettFlaeche stand={stand} blick={blick} />));
    await wegScrollen();
    await act(async () => knopf("Zum Schritt")!.click());
    const nachKlick = kamera();
    // K1 (100…300 px) in the middle of the 800 px view.
    expect(200 * nachKlick.k + nachKlick.x).toBeCloseTo(400, 0);
    // The same block measured again (fonts, a growing tile, the next line) and the tutor bar growing.
    await act(async () => root.render(<BrettFlaeche stand={{ ...stand, elemente: [{ ...k1 }, { ...k2 }] }} blick={blick} />));
    await groesseAendern();
    expect(kamera()).toEqual(nachKlick);
  });

  it("„Zum Tutor“ goes back to the tile he went to and a resize keeps it there, not on the solution sheet", async () => {
    const blatt = { art: "loesungsblatt", id: "LB", ziel: "01M61H2D000000000000000X01", x: 0, y: 0, b: 20, h: 10, wer: "tutor" } as unknown as BrettLiegend;
    const t1: BrettLiegend = { art: "text", id: "T1", text: "Hier ist er", x: 150, y: 80, wer: "tutor" };
    const stand: BrettStand = { id: "ZT3107", titel: "Übung", elemente: [blatt, t1], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    await act(async () => root.render(<BrettFlaeche stand={stand} />));
    await act(async () => {
      document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: "T1" }));
    });
    const amTutor = kamera();
    const mitteX = (1500 + 100) * amTutor.k + amTutor.x;
    expect(mitteX).toBeCloseTo(400, 0);
    // His tile carries the calm accent frame, so it is clear where he is.
    expect(box.querySelector<HTMLElement>('.brett-el[data-id="T1"]')!.dataset.signal).toBe("aktiv");
    // The tutor bar grows while he writes: the view stays at his tile instead of jumping to the sheet.
    await groesseAendern();
    expect(kamera()).toEqual(amTutor);
    // Looked away, „Zum Tutor“ brings the same place back, and the next resize keeps it.
    await wegScrollen();
    await act(async () => knopf("Zum Tutor")!.click());
    expect(kamera()).toEqual(amTutor);
    await groesseAendern();
    expect(kamera()).toEqual(amTutor);
  });
});
