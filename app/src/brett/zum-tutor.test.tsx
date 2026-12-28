// @vitest-environment happy-dom
import { Profiler, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettFlaeche } from "./BrettFlaeche";
import { KACHEL_FAHREN, KACHEL_RAND } from "./geometrie";
import { abspiel } from "./lektion";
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
  let groesser: { cb: ResizeObserverCallback; ziele: Element[] }[] = [];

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
      eintrag: { cb: ResizeObserverCallback; ziele: Element[] };
      constructor(cb: ResizeObserverCallback) {
        this.eintrag = { cb, ziele: [] };
        groesser.push(this.eintrag);
      }
      observe(el: Element) {
        this.eintrag.ziele.push(el);
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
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
      for (const { cb } of groesser) cb([], {} as ResizeObserver);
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

  it("clears the driven target once a tutor block takes over, so a resize afterwards holds the solution sheet", async () => {
    const blatt = { art: "loesungsblatt", id: "LB", ziel: "01M61H2D000000000000000X01", x: 0, y: 0, b: 20, h: 10, wer: "tutor" } as unknown as BrettLiegend;
    const q1: BrettLiegend = { art: "text", id: "Q1", text: "Frage", x: 150, y: 80, wer: "tutor" };
    const b1: BrettLiegend = { art: "text", id: "B1", text: "Block", x: 50, y: 20, wer: "tutor" };
    const stand: BrettStand = { id: "ZT3107-B", titel: "Übung", elemente: [q1, blatt, b1], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    await act(async () => root.render(<BrettFlaeche stand={stand} />));
    await act(async () => {
      document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: "Q1" }));
    });
    expect(box.querySelector<HTMLElement>('.brett-el[data-id="Q1"]')!.dataset.signal).toBe("aktiv");
    // A block plays (`blick` set), then the tutor writes into the sheet (`blick = undefined`).
    await act(async () =>
      root.render(<BrettFlaeche stand={{ ...stand, elemente: [q1, blatt, b1] }} blick={{ id: "B1", schritt: "BL1:1", gruppe: ["B1"] }} />),
    );
    await act(async () =>
      root.render(<BrettFlaeche stand={{ ...stand, elemente: [q1, blatt, b1] }} blick={undefined} />),
    );
    expect(box.querySelector<HTMLElement>('.brett-el[data-id="Q1"]')!.dataset.signal).toBeUndefined();
    await groesseAendern();
    const nachResize = kamera();
    // Solution sheet (0…200 px) centered in 800 px, not Q1 (1500…1700 px).
    expect(100 * nachResize.k + nachResize.x).toBeCloseTo(400, 0);
  });

  it("frames a played tafel tile on KACHEL_FAHREN(null), marks it active and offers „Zum Tutor“", async () => {
    vi.spyOn(abspiel, "tafel").mockReturnValue("TAFEL-1");
    const tafel = { art: "tafel", id: "TF1", ziel: "TAFEL-1", x: 120, y: 40, b: 20, h: 10, wer: "tutor" } as unknown as BrettLiegend;
    const stand: BrettStand = { id: "ZT3107-T", titel: "Lektion", elemente: [tafel], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    await act(async () => root.render(<BrettFlaeche stand={stand} />));
    await wegScrollen();
    await act(async () => {
      document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: null }));
    });
    const anTafel = kamera();
    expect((1200 + 100) * anTafel.k + anTafel.x).toBeCloseTo(400, 0);
    expect(box.querySelector<HTMLElement>('.brett-el[data-id="TF1"]')!.dataset.signal).toBe("aktiv");
    await wegScrollen();
    expect(knopf("Zum Tutor")).toBeTruthy();
    await act(async () => knopf("Zum Tutor")!.click());
    expect(kamera()).toEqual(anTafel);
  });

  it("uses measured reserved height on KACHEL_FAHREN for a still-growing calculation", async () => {
    const kurz = { art: "rechnung", id: "R1", zeilen: [{ formel: "a=1" }], x: 10, y: 10, wer: "tutor" } as unknown as BrettLiegend;
    const lang = { art: "rechnung", id: "R1", zeilen: [{ formel: "a=1" }, { formel: "b=2" }, { formel: "c=3" }, { formel: "d=4" }], x: 10, y: 10, wer: "tutor" } as unknown as BrettLiegend;
    const stand: BrettStand = { id: "ZT3107-G", titel: "Rechnung", elemente: [kurz], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    const ganz: BrettStand = { ...stand, elemente: [lang] };
    await act(async () => root.render(<BrettFlaeche stand={stand} ganz={ganz} />));
    await wegScrollen();
    await act(async () => {
      document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: "R1" }));
    });
    const nachFahren = kamera();
    // Reserved box is 400 px tall (100 + 3 × 100) starting at y=100, so `passeKachel` treats it as a tall column aligned at `KACHEL_RAND` (not centered as a 100 px tile).
    expect(100 * nachFahren.k + nachFahren.y).toBeCloseTo(KACHEL_RAND, 0);
    await groesseAendern();
    expect(kamera()).toEqual(nachFahren);
    await wegScrollen();
    await act(async () => knopf("Zum Tutor")!.click());
    expect(kamera()).toEqual(nachFahren);
  });

  it("keeps all tiles of an array KACHEL_FAHREN detail on resize and „Zum Tutor“", async () => {
    const t1: BrettLiegend = { art: "text", id: "A1", text: "Eins", x: 20, y: 10, wer: "tutor" };
    const t2: BrettLiegend = { art: "text", id: "A2", text: "Zwei", x: 70, y: 10, wer: "tutor" };
    const stand: BrettStand = { id: "ZT3107-A", titel: "Paar", elemente: [t1, t2], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    await act(async () => root.render(<BrettFlaeche stand={stand} />));
    await act(async () => {
      document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: ["A1", "A2"] }));
    });
    const amPaar = kamera();
    // Center of A1 (200…400) and A2 (700…900) is 550 px, not A1's 300 px.
    expect(550 * amPaar.k + amPaar.x).toBeCloseTo(400, 0);
    expect(box.querySelector<HTMLElement>('.brett-el[data-id="A1"]')!.dataset.signal).toBe("aktiv");
    await groesseAendern();
    expect(kamera()).toEqual(amPaar);
    await wegScrollen();
    await act(async () => knopf("Zum Tutor")!.click());
    expect(kamera()).toEqual(amPaar);
  });

  it("does not re-render when the tutor bar resizes without changing the free area", async () => {
    const t1: BrettLiegend = { art: "text", id: "S1", text: "Ruhig", x: 20, y: 10, wer: "tutor" };
    const stand: BrettStand = { id: "ZT3107-R", titel: "Ruhig", elemente: [t1], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    let commits = 0;
    await act(async () =>
      root.render(
        <div className="tutor-whiteboard">
          <Profiler id="b" onRender={() => { commits += 1; }}>
            <BrettFlaeche stand={stand} />
          </Profiler>
          <div className="hans-unten">
            <div className="hans-karte" />
          </div>
        </div>,
      ),
    );
    const karte = box.querySelector(".hans-karte")!;
    const kartenBeobachter = groesser.filter(({ ziele }) => ziele.includes(karte));
    expect(kartenBeobachter.length).toBeGreaterThan(0);
    await act(async () => {
      document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: "S1" }));
    });
    const vorResize = commits;
    await act(async () => {
      for (const { cb } of kartenBeobachter) cb([], {} as ResizeObserver);
    });
    expect(commits).toBe(vorResize);
  });
});
