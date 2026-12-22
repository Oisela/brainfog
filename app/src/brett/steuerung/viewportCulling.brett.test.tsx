// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettFlaeche } from "../BrettFlaeche";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function grossesTestBrett(anzahl = 60): BrettStand {
  // 60 tiles laid out horizontally: each tile is 200×120 world px (20×12 board units), spaced 400 world px apart.
  const elemente: BrettLiegend[] = Array.from({ length: anzahl }, (_, i) => ({
    id: `k-${i}`,
    art: "kasten",
    wer: "ich",
    titel: `Kachel ${i}`,
    x: i * 40,
    y: 0,
    b: 20,
    h: 12,
  }));
  return {
    id: "brett-culling-test",
    titel: "Großes Brett",
    elemente,
    fremde: [],
    verbindungen: [],
    schritte: [],
    gemeldet: [],
  };
}

class FakeResizeObserver {
  static instanzen: FakeResizeObserver[] = [];
  private cb: ResizeObserverCallback;
  ziele = new Set<Element>();
  disconnected = false;

  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
    FakeResizeObserver.instanzen.push(this);
  }
  observe(el: Element) {
    this.ziele.add(el);
  }
  unobserve(el: Element) {
    this.ziele.delete(el);
  }
  disconnect() {
    this.disconnected = true;
    this.ziele.clear();
  }
  trigger(el: Element, width: number, height: number) {
    if (!this.ziele.has(el)) return;
    this.cb(
      [{ target: el, contentRect: { width, height } as DOMRectReadOnly } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
}

function setzeRaumGroesse(raum: HTMLElement, width: number, height: number) {
  Object.defineProperty(raum, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(raum, "clientHeight", { configurable: true, value: height });
}

describe("BrettFlaeche Viewport-Culling (#2674)", () => {
  let host: HTMLDivElement;
  let root: Root;
  let originalResizeObserver: typeof ResizeObserver | undefined;

  beforeEach(() => {
    FakeResizeObserver.instanzen = [];
    originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    if (originalResizeObserver === undefined) {
      delete (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    } else {
      globalThis.ResizeObserver = originalResizeObserver;
    }
    vi.restoreAllMocks();
  });

  it("renders all tiles fail-open when viewport is 0x0 (jsdom/unmeasured)", () => {
    const stand = grossesTestBrett(60);
    act(() => {
      root.render(<BrettFlaeche stand={stand} />);
    });

    const gemountet = host.querySelectorAll(".brett-welt > [data-id]");
    expect(gemountet.length).toBe(60);
  });

  it("unmounts off-screen tiles on a 60-tile board and updates on ResizeObserver and pan", () => {
    const stand = grossesTestBrett(60);
    act(() => {
      root.render(<BrettFlaeche stand={stand} />);
    });

    const raum = host.querySelector<HTMLElement>(".brett-raum")!;
    expect(raum).toBeTruthy();

    // Activate a 1000×800 viewport via ResizeObserver and reset zoom to 100 % so tiles span far beyond the screen.
    act(() => {
      setzeRaumGroesse(raum, 1000, 800);
      for (const ro of FakeResizeObserver.instanzen) ro.trigger(raum, 1000, 800);
    });
    const zoomReset = host.querySelector<HTMLElement>(".brett-zoom")!;
    act(() => {
      zoomReset.click();
    });

    const sichtbarNachZoom = [...host.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
    expect(sichtbarNachZoom.length).toBeGreaterThan(0);
    expect(sichtbarNachZoom.length).toBeLessThan(15);
    expect(sichtbarNachZoom).not.toContain("k-59");

    // Pan far to the right with ArrowRight: earlier tiles unmount, new tiles mount.
    const brett = host.querySelector<HTMLElement>(".brett")!;
    act(() => {
      for (let i = 0; i < 40; i++) {
        brett.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      }
    });

    const sichtbarNachPan = [...host.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
    expect(sichtbarNachPan.length).toBeGreaterThan(0);
    expect(sichtbarNachPan.length).toBeLessThan(15);
    expect(sichtbarNachPan).not.toEqual(sichtbarNachZoom);

    // ResizeObserver cleans up on unmount.
    const beobachter = [...FakeResizeObserver.instanzen];
    act(() => root.unmount());
    expect(beobachter.some((ro) => ro.disconnected)).toBe(true);
  });

  it("keeps focused/selected tile mounted even when panned off-screen", () => {
    const stand = grossesTestBrett(60);
    const aendern = vi.fn(() => Promise.resolve(stand));
    act(() => {
      root.render(<BrettFlaeche stand={stand} aendern={aendern} />);
    });

    const raum = host.querySelector<HTMLElement>(".brett-raum")!;
    act(() => {
      setzeRaumGroesse(raum, 1000, 800);
      for (const ro of FakeResizeObserver.instanzen) ro.trigger(raum, 1000, 800);
    });

    // Zoom to 100 % on the left side where k-0 is visible.
    act(() => {
      host.querySelector<HTMLElement>(".brett-zoom")!.click();
    });

    // Focus/select k-0 by dispatching pointerdown + pointerup on it (sets wahl = "k-0").
    const ersteKachel = host.querySelector<HTMLElement>('[data-id="k-0"]');
    expect(ersteKachel).toBeTruthy();
    act(() => {
      ersteKachel!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: 10, clientY: 10 }));
      ersteKachel!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, clientX: 10, clientY: 10 }));
    });

    // Pan far away so k-0 and k-1 are both well outside the viewport + 250px overscan.
    const brett = host.querySelector<HTMLElement>(".brett")!;
    act(() => {
      for (let i = 0; i < 60; i++) {
        brett.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      }
    });

    const ids = [...host.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
    expect(ids).toContain("k-0");
    expect(ids).not.toContain("k-1");
    expect(ids.length).toBeLessThan(15);
  });

  it("keeps an actively dragged tile mounted even while dragged outside the viewport", () => {
    const stand = grossesTestBrett(60);
    const aendern = vi.fn(() => Promise.resolve(stand));
    act(() => {
      root.render(<BrettFlaeche stand={stand} aendern={aendern} />);
    });

    const raum = host.querySelector<HTMLElement>(".brett-raum")!;
    act(() => {
      setzeRaumGroesse(raum, 1000, 800);
      for (const ro of FakeResizeObserver.instanzen) ro.trigger(raum, 1000, 800);
    });
    act(() => {
      host.querySelector<HTMLElement>(".brett-zoom")!.click();
    });

    // Start dragging k-0 far past the viewport edge without releasing.
    const ersteKachel = host.querySelector<HTMLElement>('[data-id="k-0"]')!;
    expect(ersteKachel).toBeTruthy();
    act(() => {
      ersteKachel.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 2, clientX: 50, clientY: 50 }));
      raum.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, button: 0, pointerId: 2, clientX: -3000, clientY: 50 }));
    });

    const ids = [...host.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
    expect(ids).toContain("k-0");
    expect(ids.length).toBeLessThan(15);
  });
});
