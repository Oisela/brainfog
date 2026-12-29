// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEISPIEL } from "./beispiel";
import { BrettFlaeche } from "./BrettFlaeche";
import { rad, ZOOM_MAX, ZOOM_MIN, type Kamera } from "./geometrie";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (p: string) => p,
  isTauri: () => false,
}));

const naechsterFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

const leseTransform = (el: HTMLElement): Kamera => {
  const m = /translate\((-?[\d.e+-]+)px,\s*(-?[\d.e+-]+)px\)\s*scale\(([\d.e+-]+)\)/.exec(el.style.transform);
  if (!m) throw new Error(`Unerwartetes transform: ${el.style.transform}`);
  return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
};

const radEvent = (
  init: Partial<WheelEventInit> & { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; clientX?: number; clientY?: number },
): WheelEvent => {
  const ev = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
  // happy-dom drops modifier keys and pointer coordinates from WheelEventInit.
  for (const key of ["ctrlKey", "metaKey", "shiftKey", "clientX", "clientY", "deltaMode"] as const) {
    if (init[key] !== undefined && ev[key] !== init[key]) {
      Object.defineProperty(ev, key, { value: init[key] });
    }
  }
  return ev;
};

const gesteEvent = (type: "gesturestart" | "gesturechange" | "gestureend", scale: number, clientX = 0, clientY = 0): Event => {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(ev, {
    scale: { value: scale },
    clientX: { value: clientX },
    clientY: { value: clientY },
  });
  return ev;
};

const setzeScrollMetrik = (
  el: HTMLElement,
  m: { clientWidth?: number; scrollWidth?: number; scrollLeft?: number; clientHeight?: number; scrollHeight?: number; scrollTop?: number },
) => {
  for (const [k, v] of Object.entries(m)) {
    Object.defineProperty(el, k, { configurable: true, writable: true, value: v });
  }
};

describe("rad() Touchpad- und Mausrad-Mathematik (FB3388)", () => {
  const basis = { deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false };

  it("zoomt proportional zu kleinen Pinch-Deltas um den Cursor-Punkt und klemmt an Min/Max", () => {
    const start: Kamera = { x: 40, y: -20, k: 1 };
    const px = 320;
    const py = 180;
    const weltVorX = (px - start.x) / start.k;
    const weltVorY = (py - start.y) / start.k;

    const klein = rad(start, { ...basis, ctrlKey: true, deltaY: -5 }, px, py);
    const mittel = rad(start, { ...basis, ctrlKey: true, deltaY: -10 }, px, py);
    expect(klein.k).toBeGreaterThan(start.k);
    expect(mittel.k).toBeGreaterThan(klein.k);
    expect(mittel.k).toBeLessThan(start.k * 1.2);
    // World point under cursor remains fixed.
    expect((px - mittel.x) / mittel.k).toBeCloseTo(weltVorX, 6);
    expect((py - mittel.y) / mittel.k).toBeCloseTo(weltVorY, 6);

    // Zero deltaY during pinch leaves camera untouched.
    expect(rad(start, { ...basis, ctrlKey: true, deltaY: 0 }, px, py)).toEqual(start);

    // Clamps cleanly to ZOOM_MAX and ZOOM_MIN.
    expect(rad({ x: 0, y: 0, k: ZOOM_MAX }, { ...basis, ctrlKey: true, deltaY: -120 }, px, py).k).toBe(ZOOM_MAX);
    expect(rad({ x: 0, y: 0, k: ZOOM_MIN }, { ...basis, ctrlKey: true, deltaY: 120 }, px, py).k).toBe(ZOOM_MIN);
  });

  it("unterstützt metaKey-Zoom (macOS) sowie klassisches Mausrad (Zeilen- und Seitenmodus)", () => {
    const start: Kamera = { x: 10, y: 20, k: 1 };
    const cmdZoom = rad(start, { ...basis, metaKey: true, deltaY: -10 }, 250, 150);
    const ctrlZoom = rad(start, { ...basis, ctrlKey: true, deltaY: -10 }, 250, 150);
    expect(cmdZoom).toEqual(ctrlZoom);

    // Classic mouse wheel in line mode (deltaMode === 1) and page mode (deltaMode === 2).
    expect(rad(start, { ...basis, deltaMode: 1, deltaY: 3 }, 0, 0)).toEqual({ x: 10, y: 20 - 99, k: 1 });
    expect(rad(start, { ...basis, deltaMode: 2, deltaY: 1 }, 0, 0)).toEqual({ x: 10, y: 20 - 300, k: 1 });
    expect(rad(start, { ...basis, ctrlKey: true, deltaMode: 1, deltaY: -3 }, 200, 100).k).toBeCloseTo(1.2);
  });

  it("verschiebt beim Zwei-Finger-Panning in X und Y gleichzeitig", () => {
    const start: Kamera = { x: 15, y: -25, k: 1.5 };
    expect(rad(start, { ...basis, deltaX: 32, deltaY: -18 }, 0, 0)).toEqual({ x: -17, y: -7, k: 1.5 });
  });
});

describe("BrettFlaeche Touchpad-Gesten (FB3388)", () => {
  let box: HTMLDivElement;
  let root: Root;
  const origRect = Element.prototype.getBoundingClientRect;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.classList?.contains("brett-raum")) {
        return { left: 100, top: 50, right: 900, bottom: 650, width: 800, height: 600, x: 100, y: 50, toJSON: () => ({}) } as DOMRect;
      }
      return origRect.call(this);
    };
  });

  afterEach(async () => {
    Element.prototype.getBoundingClientRect = origRect;
    await act(async () => root.unmount());
    box.remove();
  });

  const renderBrett = async () => {
    await act(async () => root.render(<BrettFlaeche stand={BEISPIEL} />));
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    return { raum, welt };
  };

  it("Pinch-Zoom (wheel mit ctrlKey und metaKey) zoomt sanft um die Cursor-Position und ruft preventDefault auf", async () => {
    const { raum, welt } = await renderBrett();
    const vorher = leseTransform(welt);
    const clientX = 400; // px = 400 - 100 = 300
    const clientY = 250; // py = 250 - 50 = 200
    const px = 300;
    const py = 200;
    const weltVorX = (px - vorher.x) / vorher.k;
    const weltVorY = (py - vorher.y) / vorher.k;

    const ev = radEvent({ ctrlKey: true, deltaY: -10, clientX, clientY });
    await act(async () => {
      raum.dispatchEvent(ev);
      await naechsterFrame();
    });

    expect(ev.defaultPrevented).toBe(true);
    const nachher = leseTransform(welt);
    expect(nachher.k).toBeGreaterThan(vorher.k);
    expect(nachher.k).toBeLessThan(vorher.k * 1.2);
    expect((px - nachher.x) / nachher.k).toBeCloseTo(weltVorX, 4);
    expect((py - nachher.y) / nachher.k).toBeCloseTo(weltVorY, 4);

    // metaKey (macOS Cmd+wheel) zooms around cursor too.
    const evMeta = radEvent({ metaKey: true, deltaY: 10, clientX, clientY });
    await act(async () => {
      raum.dispatchEvent(evMeta);
      await naechsterFrame();
    });
    expect(evMeta.defaultPrevented).toBe(true);
    const nachMeta = leseTransform(welt);
    expect(nachMeta.k).toBeCloseTo(vorher.k, 4);
    expect((px - nachMeta.x) / nachMeta.k).toBeCloseTo(weltVorX, 4);
    expect((py - nachMeta.y) / nachMeta.k).toBeCloseTo(weltVorY, 4);
  });

  it("WebKit/macOS gesturestart/gesturechange zoomt um den Cursor ohne Doppel-Zoom mit ctrlKey-wheel", async () => {
    const { raum, welt } = await renderBrett();
    const vorher = leseTransform(welt);
    const px = 300;
    const py = 200;
    const weltVorX = (px - vorher.x) / vorher.k;
    const weltVorY = (py - vorher.y) / vorher.k;

    const start = gesteEvent("gesturestart", 1, 400, 250);
    const change = gesteEvent("gesturechange", 1.25, 400, 250);
    const wheelWaehrendGeste = radEvent({ ctrlKey: true, deltaY: -15, clientX: 400, clientY: 250 });
    const ende = gesteEvent("gestureend", 1.25, 400, 250);

    await act(async () => {
      raum.dispatchEvent(start);
      raum.dispatchEvent(change);
      raum.dispatchEvent(wheelWaehrendGeste);
      raum.dispatchEvent(ende);
      await naechsterFrame();
    });

    expect(start.defaultPrevented).toBe(true);
    expect(change.defaultPrevented).toBe(true);
    expect(wheelWaehrendGeste.defaultPrevented).toBe(true);
    expect(ende.defaultPrevented).toBe(true);
    const nachher = leseTransform(welt);
    // Zoomed only by gesture scale 1.25 (wheel event during gesture did not double-zoom).
    expect(nachher.k).toBeCloseTo(vorher.k * 1.25, 4);
    expect((px - nachher.x) / nachher.k).toBeCloseTo(weltVorX, 4);
    expect((py - nachher.y) / nachher.k).toBeCloseTo(weltVorY, 4);

    // After gestureend, ctrlKey wheel zooms normally again.
    const danach = radEvent({ ctrlKey: true, deltaY: -10, clientX: 400, clientY: 250 });
    await act(async () => {
      raum.dispatchEvent(danach);
      await naechsterFrame();
    });
    expect(leseTransform(welt).k).toBeGreaterThan(nachher.k);
  });

  it("Zwei-Finger-Panning (wheel mit deltaX/deltaY ohne ctrlKey) verschiebt den Viewport", async () => {
    const { raum, welt } = await renderBrett();
    const vorher = leseTransform(welt);

    const ev = radEvent({ deltaX: 48, deltaY: -32 });
    await act(async () => {
      raum.dispatchEvent(ev);
      await naechsterFrame();
    });

    expect(ev.defaultPrevented).toBe(true);
    const nachher = leseTransform(welt);
    expect(nachher.x).toBeCloseTo(vorher.x - 48, 4);
    expect(nachher.y).toBeCloseTo(vorher.y + 32, 4);
    expect(nachher.k).toBeCloseTo(vorher.k, 6);
  });

  it("klaut kein Scroll-Event aus einer intern scrollbaren Kachel (.brett-web-inhalt), solange sie noch scrollen kann", async () => {
    const { welt } = await renderBrett();

    // Real scrollable tile container inside .brett-raum (.brett-web-inhalt has overflow: auto).
    const scroller = document.createElement("div");
    scroller.className = "brett-web-inhalt";
    scroller.style.overflowY = "auto";
    scroller.style.overflowX = "auto";
    const inhalt = document.createElement("p");
    inhalt.textContent = "Langer Inhalt";
    scroller.appendChild(inhalt);
    welt.appendChild(scroller);
    setzeScrollMetrik(scroller, {
      clientHeight: 200,
      scrollHeight: 600,
      scrollTop: 50,
      clientWidth: 200,
      scrollWidth: 500,
      scrollLeft: 40,
    });

    const start = leseTransform(welt);

    // 1. Vertical scroll down while room remains -> whiteboard must NOT steal it.
    const runter = radEvent({ deltaY: 40 });
    await act(async () => {
      inhalt.dispatchEvent(runter);
      await naechsterFrame();
    });
    expect(runter.defaultPrevented).toBe(false);
    expect(leseTransform(welt)).toEqual(start);

    // 2. Vertical scroll up while scrollTop > 0 -> whiteboard must NOT steal it.
    const hoch = radEvent({ deltaY: -40 });
    await act(async () => {
      inhalt.dispatchEvent(hoch);
      await naechsterFrame();
    });
    expect(hoch.defaultPrevented).toBe(false);
    expect(leseTransform(welt)).toEqual(start);

    // 3. Horizontal two-finger scroll while horizontal room remains -> whiteboard must NOT steal it.
    const rechts = radEvent({ deltaX: 30, deltaY: 0 });
    await act(async () => {
      inhalt.dispatchEvent(rechts);
      await naechsterFrame();
    });
    expect(rechts.defaultPrevented).toBe(false);
    expect(leseTransform(welt)).toEqual(start);

    // 4. At top edge (scrollTop = 0), scrolling further up -> whiteboard pans.
    scroller.scrollTop = 0;
    const obenDrueber = radEvent({ deltaY: -40 });
    await act(async () => {
      inhalt.dispatchEvent(obenDrueber);
      await naechsterFrame();
    });
    expect(obenDrueber.defaultPrevented).toBe(true);
    const nachOben = leseTransform(welt);
    expect(nachOben.y).toBeCloseTo(start.y + 40, 4);

    // 5. At bottom edge (scrollTop + clientHeight === scrollHeight), scrolling further down -> whiteboard pans.
    scroller.scrollTop = 400;
    const untenDrueber = radEvent({ deltaY: 40 });
    await act(async () => {
      inhalt.dispatchEvent(untenDrueber);
      await naechsterFrame();
    });
    expect(untenDrueber.defaultPrevented).toBe(true);
    expect(leseTransform(welt).y).toBeCloseTo(nachOben.y - 40, 4);

    // 6. Pinch-zoom (ctrlKey: true) over a scrollable tile STILL zooms the whiteboard and prevents page zoom.
    scroller.scrollTop = 100;
    const vorPinch = leseTransform(welt);
    const pinch = radEvent({ ctrlKey: true, deltaY: -10, clientX: 400, clientY: 250 });
    await act(async () => {
      inhalt.dispatchEvent(pinch);
      await naechsterFrame();
    });
    expect(pinch.defaultPrevented).toBe(true);
    expect(leseTransform(welt).k).toBeGreaterThan(vorPinch.k);
  });

  it("lässt Scrollen und Pinch-Zoom in geöffneten Popovers (.flaechen-menue, .brett-web-eingabe) nicht ans Brett durch", async () => {
    const aendern = vi.fn(async () => BEISPIEL);
    await act(async () => root.render(<BrettFlaeche stand={BEISPIEL} aendern={aendern} />));
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;

    // Open context menu (.flaechen-menue) via right-click on the board.
    await act(async () => {
      raum.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 220, clientY: 160 }));
    });
    const menue = box.querySelector<HTMLElement>(".flaechen-menue");
    expect(menue).not.toBeNull();
    const start = leseTransform(welt);

    // Wheel scroll inside .flaechen-menue (even without overflow / with deltaX) must neither close it nor pan the board.
    const imMenue = radEvent({ deltaX: 12, deltaY: 60 });
    await act(async () => {
      menue!.dispatchEvent(imMenue);
      await naechsterFrame();
    });
    expect(imMenue.defaultPrevented).toBe(false);
    expect(box.querySelector(".flaechen-menue")).not.toBeNull();
    expect(leseTransform(welt)).toEqual(start);

    // Pinch-zoom inside .flaechen-menue prevents page zoom without closing or zooming the board.
    const zoomImMenue = radEvent({ ctrlKey: true, deltaY: -10, clientX: 220, clientY: 160 });
    await act(async () => {
      menue!.dispatchEvent(zoomImMenue);
      await naechsterFrame();
    });
    expect(zoomImMenue.defaultPrevented).toBe(true);
    expect(box.querySelector(".flaechen-menue")).not.toBeNull();
    expect(leseTransform(welt)).toEqual(start);

    // Scroll inside .brett-web-eingabe keeps the board still too.
    const webPopover = document.createElement("div");
    webPopover.className = "brett-web-eingabe";
    const liste = document.createElement("div");
    liste.className = "brett-web-vorschlaege";
    webPopover.appendChild(liste);
    raum.appendChild(webPopover);

    const imWeb = radEvent({ deltaX: 8, deltaY: 40 });
    const zoomImWeb = radEvent({ metaKey: true, deltaY: -10, clientX: 250, clientY: 180 });
    await act(async () => {
      liste.dispatchEvent(imWeb);
      liste.dispatchEvent(zoomImWeb);
      await naechsterFrame();
    });
    expect(imWeb.defaultPrevented).toBe(false);
    expect(zoomImWeb.defaultPrevented).toBe(true);
    expect(leseTransform(welt)).toEqual(start);
  });

  it("ignorierter gesturestart auf .brett-pdf.aktiv springt bei Drift nach außen nicht; blur/visibilitychange/Ablauf lösen gesteSkala", async () => {
    const { raum, welt } = await renderBrett();
    const pdf = document.createElement("div");
    pdf.className = "brett-pdf aktiv";
    welt.appendChild(pdf);

    const start = leseTransform(welt);

    // 1. Pinch starts on active PDF and drifts onto .brett-raum -> no whiteboard zoom jump.
    await act(async () => {
      pdf.dispatchEvent(gesteEvent("gesturestart", 1, 300, 200));
      raum.dispatchEvent(gesteEvent("gesturechange", 1.6, 450, 250));
      raum.dispatchEvent(gesteEvent("gestureend", 1.6, 450, 250));
      await naechsterFrame();
    });
    expect(leseTransform(welt)).toEqual(start);

    // 2. Dropped gestureend -> window blur resets gesteSkala so ctrlKey wheel works immediately.
    await act(async () => {
      raum.dispatchEvent(gesteEvent("gesturestart", 1, 400, 250));
      raum.dispatchEvent(gesteEvent("gesturechange", 1.1, 400, 250));
      window.dispatchEvent(new Event("blur"));
      await naechsterFrame();
    });
    const nachGeste1 = leseTransform(welt);
    expect(nachGeste1.k).toBeCloseTo(start.k * 1.1, 4);

    await act(async () => {
      raum.dispatchEvent(radEvent({ ctrlKey: true, deltaY: -10, clientX: 400, clientY: 250 }));
      await naechsterFrame();
    });
    const nachBlurWheel = leseTransform(welt);
    expect(nachBlurWheel.k).toBeGreaterThan(nachGeste1.k);

    // 3. Dropped gestureend -> document visibilitychange also resets gesteSkala.
    await act(async () => {
      raum.dispatchEvent(gesteEvent("gesturestart", 1, 400, 250));
      raum.dispatchEvent(gesteEvent("gesturechange", 1.05, 400, 250));
      document.dispatchEvent(new Event("visibilitychange"));
      await naechsterFrame();
    });
    const nachGeste2 = leseTransform(welt);
    await act(async () => {
      raum.dispatchEvent(radEvent({ ctrlKey: true, deltaY: -10, clientX: 400, clientY: 250 }));
      await naechsterFrame();
    });
    expect(leseTransform(welt).k).toBeGreaterThan(nachGeste2.k);

    // 4. Dropped gestureend without blur/visibilitychange -> stale gesture expires before permanently locking wheel zoom.
    const jetztSpy = vi.spyOn(Date, "now");
    try {
      jetztSpy.mockReturnValue(10_000);
      await act(async () => {
        raum.dispatchEvent(gesteEvent("gesturestart", 1, 400, 250));
        raum.dispatchEvent(gesteEvent("gesturechange", 1.05, 400, 250));
        await naechsterFrame();
      });
      const nachGeste3 = leseTransform(welt);
      jetztSpy.mockReturnValue(10_500);
      await act(async () => {
        raum.dispatchEvent(radEvent({ ctrlKey: true, deltaY: -10, clientX: 400, clientY: 250 }));
        await naechsterFrame();
      });
      expect(leseTransform(welt).k).toBeGreaterThan(nachGeste3.k);
    } finally {
      jetztSpy.mockRestore();
    }
  });

  it("pannt über ungewählter Notiz inkl. breiter Blockformel (.cm-formel-block) und vermeidet Style-Reads über normalen Kacheln (BF-P15)", async () => {
    const { welt } = await renderBrett();

    // Unselected note containing a wide overflow-x: auto block formula (.cm-formel-block).
    const notiz = document.createElement("div");
    notiz.className = "brett-notiz-scroll";
    const formel = document.createElement("div");
    formel.className = "cm-formel-block";
    formel.style.overflowX = "auto";
    notiz.appendChild(formel);
    welt.appendChild(notiz);
    setzeScrollMetrik(formel, { clientWidth: 200, scrollWidth: 600, scrollLeft: 20 });

    const start = leseTransform(welt);
    const styleSpy = vi.spyOn(window, "getComputedStyle");
    try {
      const quer = radEvent({ deltaX: 35, deltaY: 0 });
      await act(async () => {
        formel.dispatchEvent(quer);
        await naechsterFrame();
      });
      expect(quer.defaultPrevented).toBe(true);
      expect(leseTransform(welt).x).toBeCloseTo(start.x - 35, 4);
      expect(styleSpy).not.toHaveBeenCalled();

      // Panning over an ordinary tile inside .brett-welt triggers zero getComputedStyle calls (BF-P15).
      const kachel = welt.querySelector<HTMLElement>("[data-id]")!;
      const vorKachel = leseTransform(welt);
      const ueberKachel = radEvent({ deltaX: 20, deltaY: 15 });
      await act(async () => {
        kachel.dispatchEvent(ueberKachel);
        await naechsterFrame();
      });
      expect(ueberKachel.defaultPrevented).toBe(true);
      expect(leseTransform(welt).x).toBeCloseTo(vorKachel.x - 20, 4);
      expect(leseTransform(welt).y).toBeCloseTo(vorKachel.y - 15, 4);
      expect(styleSpy).not.toHaveBeenCalled();
    } finally {
      styleSpy.mockRestore();
    }
  });
});
