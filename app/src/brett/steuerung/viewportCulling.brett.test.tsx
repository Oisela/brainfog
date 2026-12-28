// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettFlaeche } from "../BrettFlaeche";
import { FeedbackOverlay } from "../../feedback/FeedbackOverlay";
import { FeedbackSymbol } from "../../feedback/FeedbackSymbol";
import { setzeAnfragenZurueck } from "../../feedback/anfrage";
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

  it("remounts a culled tile immediately when a stand update / undo moves it back into the viewport (real non-zero DOM boxes)", () => {
    const eig = {
      offsetLeft: (el: HTMLElement) => parseFloat(el.style.left) || 0,
      offsetTop: (el: HTMLElement) => parseFloat(el.style.top) || 0,
      offsetWidth: (el: HTMLElement) => (el.dataset.id ? parseFloat(el.style.width) || 200 : 0),
      offsetHeight: (el: HTMLElement) => (el.dataset.id ? parseFloat(el.style.height) || 120 : 0),
    };
    const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    try {
      const stand = grossesTestBrett(60);
      act(() => {
        root.render(<BrettFlaeche stand={stand} />);
      });

      const raum = host.querySelector<HTMLElement>(".brett-raum")!;
      act(() => {
        setzeRaumGroesse(raum, 1000, 800);
        for (const ro of FakeResizeObserver.instanzen) ro.trigger(raum, 1000, 800);
      });
      // Frame k-0 into the 1000×800 viewport so k-0 is visible and k-59 (at x = 23600 px) is culled.
      act(() => {
        document.dispatchEvent(new CustomEvent("lern-kachel-zeigen", { detail: "k-0" }));
      });
      const vorUpdate = [...host.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
      expect(vorUpdate).toContain("k-0");
      expect(vorUpdate).not.toContain("k-59");

      // Stand update / Undo moves k-59 into the current viewport right below k-0.
      const bewegt: BrettStand = {
        ...stand,
        elemente: stand.elemente.map((e) => (e.id === "k-59" ? { ...e, x: 0, y: 20 } : e)),
      };
      act(() => {
        root.render(<BrettFlaeche stand={bewegt} />);
      });

      const nachUpdate = [...host.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
      expect(nachUpdate).toContain("k-59");
    } finally {
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("re-observes remounted tile DOM nodes in waechst ResizeObserver after panning away and back", () => {
    const stand = grossesTestBrett(60);
    act(() => {
      root.render(<BrettFlaeche stand={stand} />);
    });

    const raum = host.querySelector<HTMLElement>(".brett-raum")!;
    act(() => {
      setzeRaumGroesse(raum, 1000, 800);
      for (const ro of FakeResizeObserver.instanzen) ro.trigger(raum, 1000, 800);
    });
    act(() => {
      host.querySelector<HTMLElement>(".brett-zoom")!.click();
    });

    const anfangIds = [...host.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
    const zielId = anfangIds[0]!;
    const alterKnoten = host.querySelector<HTMLElement>(`[data-id="${zielId}"]`)!;

    const brett = host.querySelector<HTMLElement>(".brett")!;
    // Pan away until zielId is culled.
    act(() => {
      for (let i = 0; i < 40; i++) {
        brett.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      }
    });
    expect(host.querySelector(`[data-id="${zielId}"]`)).toBeNull();

    // Pan back so zielId remounts as a new DOM element.
    act(() => {
      for (let i = 0; i < 40; i++) {
        brett.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      }
    });
    const neuerKnoten = host.querySelector<HTMLElement>(`[data-id="${zielId}"]`)!;
    expect(neuerKnoten).toBeTruthy();
    expect(neuerKnoten).not.toBe(alterKnoten);
    expect(FakeResizeObserver.instanzen.some((ro) => ro.ziele.has(neuerKnoten))).toBe(true);
  });

  it("does not churn ResizeObserver or IntersectionObserver when pan/zoom leaves the visible tile set unchanged (#3116)", () => {
    let ioErzeugt = 0;
    const origIO = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      constructor() {
        ioErzeugt++;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
    const observeSpy = vi.spyOn(FakeResizeObserver.prototype, "observe");
    const unobserveSpy = vi.spyOn(FakeResizeObserver.prototype, "unobserve");
    try {
      const stand = grossesTestBrett(60);
      act(() => {
        root.render(<BrettFlaeche stand={stand} />);
      });
      const raum = host.querySelector<HTMLElement>(".brett-raum")!;
      act(() => {
        setzeRaumGroesse(raum, 1000, 800);
        for (const ro of FakeResizeObserver.instanzen) ro.trigger(raum, 1000, 800);
      });
      act(() => {
        host.querySelector<HTMLElement>(".brett-zoom")!.click();
      });

      const ioVorher = ioErzeugt;
      const observeVorher = observeSpy.mock.calls.length;
      const unobserveVorher = unobserveSpy.mock.calls.length;

      // Tiny pan (1px / ArrowRight? No, use 1px pointer drag pan + release, keeping exact same visible tiles).
      const brett = host.querySelector<HTMLElement>(".brett")!;
      const vorIds = [...host.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
      act(() => {
        raum.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 7, clientX: 200, clientY: 200 }));
        raum.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, button: 0, pointerId: 7, clientX: 205, clientY: 200 }));
        raum.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 7, clientX: 205, clientY: 200 }));
      });
      const nachIds = [...host.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
      expect(nachIds).toEqual(vorIds);
      expect(ioErzeugt).toBe(ioVorher);
      expect(observeSpy.mock.calls.length).toBe(observeVorher);
      expect(unobserveSpy.mock.calls.length).toBe(unobserveVorher);
      expect(brett).toBeTruthy();
    } finally {
      globalThis.IntersectionObserver = origIO;
    }
  });

  it("watches only direct children in the field-marking MutationObserver so internal tile edits do not trigger it (#3116)", () => {
    const observeOptionen: MutationObserverInit[] = [];
    const origMO = globalThis.MutationObserver;
    globalThis.MutationObserver = class {
      observe(_target: Node, opts?: MutationObserverInit) {
        if (opts) observeOptionen.push(opts);
      }
      disconnect() {}
      takeRecords() {
        return [];
      }
    } as unknown as typeof MutationObserver;
    try {
      const stand: BrettStand = {
        ...grossesTestBrett(4),
        elemente: [
          { id: "k-0", art: "text", wer: "tutor", text: "Hallo", x: 0, y: 0 },
          { id: "k-1", art: "text", wer: "tutor", text: "Welt", x: 40, y: 0 },
        ],
      };
      act(() => {
        root.render(<BrettFlaeche stand={stand} blick={{ id: "k-0", schritt: "s1" }} />);
      });
      expect(observeOptionen.length).toBeGreaterThan(0);
      expect(observeOptionen.every((o) => !o.subtree)).toBe(true);
    } finally {
      globalThis.MutationObserver = origMO;
    }
  });

  it("leaves no listeners or observers behind and does not churn board tiles when opening, typing in, and closing FeedbackOverlay (#3117)", () => {
    setzeAnfragenZurueck();
    const stand = grossesTestBrett(20);
    const addDoc = vi.spyOn(document, "addEventListener");
    const remDoc = vi.spyOn(document, "removeEventListener");
    const addWin = vi.spyOn(window, "addEventListener");
    const remWin = vi.spyOn(window, "removeEventListener");
    const beobachterVorher = FakeResizeObserver.instanzen.length;

    const zeige = (offen: boolean) =>
      act(() => {
        root.render(
          <>
            <BrettFlaeche stand={stand} />
            <FeedbackSymbol />
            <FeedbackOverlay offen={offen} onSchliesse={() => {}} />
          </>,
        );
      });

    zeige(false);
    const observeSpy = vi.spyOn(FakeResizeObserver.prototype, "observe");
    const unobserveSpy = vi.spyOn(FakeResizeObserver.prototype, "unobserve");
    const getSelectionSpy = vi.spyOn(document, "getSelection");
    const roNachStart = FakeResizeObserver.instanzen.length;
    const docVorOffen = addDoc.mock.calls.length - remDoc.mock.calls.length;
    const winVorOffen = addWin.mock.calls.length - remWin.mock.calls.length;

    zeige(true);
    const feld = document.body.querySelector<HTMLTextAreaElement>('textarea[aria-label="Feedback"]')!;
    expect(feld).not.toBeNull();
    getSelectionSpy.mockClear();

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      for (let i = 1; i <= 5; i++) {
        setter.call(feld, "T".repeat(i));
        feld.dispatchEvent(new Event("input", { bubbles: true }));
        document.dispatchEvent(new Event("selectionchange"));
      }
    });

    expect(getSelectionSpy).not.toHaveBeenCalled();
    expect(observeSpy).not.toHaveBeenCalled();
    expect(unobserveSpy).not.toHaveBeenCalled();
    expect(FakeResizeObserver.instanzen.length).toBe(roNachStart);

    zeige(false);
    expect(document.body.querySelector('textarea[aria-label="Feedback"]')).toBeNull();
    expect(addDoc.mock.calls.length - remDoc.mock.calls.length).toBe(docVorOffen);
    expect(addWin.mock.calls.length - remWin.mock.calls.length).toBe(winVorOffen);
    expect(FakeResizeObserver.instanzen.length).toBe(roNachStart);
    expect(roNachStart).toBeGreaterThan(beobachterVorher);
  });
});
