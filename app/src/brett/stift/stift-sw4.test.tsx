// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PALM_COOLDOWN_MS,
  handballenStand,
  istImHandballenCooldown,
  leereHandballenFuerTest,
  meldeStiftEnde,
  meldeStiftKontakt,
  shouldIgnoreDrawingPointer,
} from "./eingabe";
import { radierePunkteAusStrich } from "./glaettung";
import { zeichneStrichAufCanvas } from "./leinwand";
import { ladeSchreibblatt, type SchreibStrich } from "./seiten";
import {
  RADIER_MODI,
  STIFT_FARBEN,
  STIFT_STAERKEN,
  STIFT_WERKZEUG_KEY,
  TEXTMARKER_DECKKRAFT,
  leereStiftWerkzeugFuerTest,
  leseStiftWerkzeug,
  setzeStiftWerkzeug,
} from "./werkzeug";
import { SchreibLeinwand } from "./SchreibLeinwand";
import { LoesungsblattKachel, type Loesungsblatt } from "../kacheln/Loesungsblatt";

const invokeMock = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
  convertFileSrc: (p: string) => `asset://${p}`,
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface MockCtx {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  globalAlpha: number;
  alphaHistory: number[];
  strokeStyleHistory: string[];
  lineWidthHistory: number[];
  setTransform: ReturnType<typeof vi.fn>;
  fillRect: ReturnType<typeof vi.fn>;
  clearRect: ReturnType<typeof vi.fn>;
  beginPath: ReturnType<typeof vi.fn>;
  moveTo: ReturnType<typeof vi.fn>;
  lineTo: ReturnType<typeof vi.fn>;
  quadraticCurveTo: ReturnType<typeof vi.fn>;
  arc: ReturnType<typeof vi.fn>;
  stroke: ReturnType<typeof vi.fn>;
  fill: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  restore: ReturnType<typeof vi.fn>;
}

function makeCtx(): MockCtx {
  const alphaHistory: number[] = [];
  const strokeStyleHistory: string[] = [];
  const lineWidthHistory: number[] = [];
  const alphaStack: number[] = [];
  const ctx: MockCtx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    alphaHistory,
    strokeStyleHistory,
    lineWidthHistory,
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    stroke: vi.fn(() => {
      alphaHistory.push(ctx.globalAlpha);
      strokeStyleHistory.push(ctx.strokeStyle);
      lineWidthHistory.push(ctx.lineWidth);
    }),
    fill: vi.fn(() => {
      alphaHistory.push(ctx.globalAlpha);
    }),
    save: vi.fn(() => {
      alphaStack.push(ctx.globalAlpha);
    }),
    restore: vi.fn(() => {
      ctx.globalAlpha = alphaStack.pop() ?? 1;
    }),
  };
  return ctx;
}

function makePointer(type: string, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    button: 0,
    buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    pointerType: "pen",
    pressure: type === "pointerup" ? 0 : 0.5,
    ...init,
  });
}

describe("SW4 unit: palm-rejection cooldown, point eraser, highlighter rendering, tool persistence", () => {
  beforeEach(() => {
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
  });

  it("enforces palm-rejection cooldown during pen contact and for 400 ms after pen lift", () => {
    expect(PALM_COOLDOWN_MS).toBe(400);
    expect(istImHandballenCooldown(1000)).toBe(false);

    // Pen touches down at t=1000: active pen contact blocks touch regardless of elapsed time.
    meldeStiftKontakt(1000);
    expect(istImHandballenCooldown(1000)).toBe(true);
    expect(istImHandballenCooldown(5000)).toBe(true);
    expect(
      shouldIgnoreDrawingPointer(
        "touch",
        { nurStift: false, stiftErkannt: false, stiftAktiv: true, letzterStiftKontaktMs: 1000 },
        5000,
      ),
    ).toBe(true);
    // Pen itself is never ignored.
    expect(shouldIgnoreDrawingPointer("pen", handballenStand(), 1000)).toBe(false);

    // Pen lifts at t=1200: cooldown stays active for 400 ms (< 1600), then expires at >= 1600.
    meldeStiftEnde(1200);
    expect(istImHandballenCooldown(1200)).toBe(true);
    expect(istImHandballenCooldown(1599)).toBe(true);
    expect(istImHandballenCooldown(1600)).toBe(false);

    // Standalone state with cooldown timestamp blocks touch before 400 ms and allows it afterwards.
    const state = { nurStift: false, stiftErkannt: false, stiftAktiv: false, letzterStiftKontaktMs: 1200 };
    expect(shouldIgnoreDrawingPointer("touch", state, 1599)).toBe(true);
    expect(shouldIgnoreDrawingPointer("touch", state, 1600)).toBe(false);
    expect(shouldIgnoreDrawingPointer("mouse", state, 1300)).toBe(false);
  });

  it("splits a stroke cleanly in point-eraser mode without deleting untouched parts", () => {
    const stroke: SchreibStrich = {
      id: "st-long",
      zeigerArt: "pen",
      farbe: "blau",
      basisBreite: 2,
      punkte: [
        { x: 0, y: 50, pressure: 0.5 },
        { x: 120, y: 50, pressure: 0.5 },
      ],
    };
    let seq = 0;
    const nextId = () => `frag-${++seq}`;

    // Miss: stroke stays completely untouched.
    const miss = radierePunkteAusStrich(stroke, [60, 0], [60, 10], 10, nextId);
    expect(miss.geaendert).toBe(false);
    expect(miss.teile).toEqual([stroke]);

    // Hit right through the middle at x=60: splits into left and right fragments!
    const split = radierePunkteAusStrich(stroke, [60, 40], [60, 60], 14, nextId);
    expect(split.geaendert).toBe(true);
    expect(split.teile).toHaveLength(2);
    expect(split.teile[0].farbe).toBe("blau");
    expect(split.teile[1].farbe).toBe("blau");
    expect(split.teile[0].id).not.toBe(split.teile[1].id);
    // Left fragment ends well before 60; right fragment starts well after 60.
    expect(split.teile[0].punkte.at(-1)!.x).toBeLessThan(50);
    expect(split.teile[1].punkte[0].x).toBeGreaterThan(70);

    // Single-point dot hit -> removed completely.
    const dot: SchreibStrich = {
      id: "st-dot",
      zeigerArt: "pen",
      farbe: "ink",
      basisBreite: 2,
      punkte: [{ x: 30, y: 30, pressure: 0.5 }],
    };
    const dotHit = radierePunkteAusStrich(dot, [28, 30], [32, 30], 10, nextId);
    expect(dotHit.geaendert).toBe(true);
    expect(dotHit.teile).toHaveLength(0);
  });

  it("renders highlighter strokes semi-transparently in a single pass and restores globalAlpha", () => {
    const ctx = makeCtx();
    const markerStroke: SchreibStrich = {
      id: "st-hl",
      art: "marker",
      zeigerArt: "pen",
      farbe: "ink",
      basisBreite: 12,
      punkte: [
        { x: 10, y: 20, pressure: 0.2 },
        { x: 40, y: 20, pressure: 0.9 },
        { x: 80, y: 20, pressure: 0.4 },
      ],
    };
    zeichneStrichAufCanvas(ctx as unknown as CanvasRenderingContext2D, markerStroke);
    // Single uniform stroke call prevents dark overlap dots along the translucent highlighter band.
    expect(ctx.stroke).toHaveBeenCalledTimes(1);
    expect(ctx.alphaHistory[0]).toBeCloseTo(TEXTMARKER_DECKKRAFT, 5);
    expect(ctx.globalAlpha).toBe(1);
    expect(ctx.strokeStyleHistory[0]).toBe("#ffd400");
    expect(ctx.lineWidthHistory[0]).toBe(12);
  });

  it("persists per-user tool, color, stroke width, and eraser mode with safe fallback on corrupt storage", () => {
    expect(STIFT_FARBEN.map((f) => f.label)).toEqual(["Schwarz", "Blau", "Rot", "Grün", "Ocker"]);
    expect(STIFT_STAERKEN).toHaveLength(3);
    expect(RADIER_MODI.map((m) => m.id)).toEqual(["strich", "punkt"]);

    // Defaults.
    expect(leseStiftWerkzeug()).toEqual({
      werkzeug: "stift",
      farbe: "ink",
      staerke: "mittel",
      radierModus: "strich",
    });

    setzeStiftWerkzeug({ werkzeug: "marker", farbe: "rot", staerke: "dick", radierModus: "punkt" });
    expect(localStorage.getItem(STIFT_WERKZEUG_KEY)).not.toBeNull();
    expect(leseStiftWerkzeug()).toEqual({
      werkzeug: "marker",
      farbe: "rot",
      staerke: "dick",
      radierModus: "punkt",
    });

    // Corrupt storage falls back cleanly without throwing.
    localStorage.setItem(STIFT_WERKZEUG_KEY, "{broken-json");
    expect(leseStiftWerkzeug()).toEqual({
      werkzeug: "stift",
      farbe: "ink",
      staerke: "mittel",
      radierModus: "strich",
    });
  });

  it("keeps session tool selection when localStorage.setItem throws QuotaExceededError", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    try {
      setzeStiftWerkzeug({ werkzeug: "marker", farbe: "rot", staerke: "dick", radierModus: "punkt" });
      expect(leseStiftWerkzeug()).toEqual({
        werkzeug: "marker",
        farbe: "rot",
        staerke: "dick",
        radierModus: "punkt",
      });
      // Second incremental update also preserves earlier session state instead of reverting.
      setzeStiftWerkzeug({ farbe: "gruen" });
      expect(leseStiftWerkzeug()).toEqual({
        werkzeug: "marker",
        farbe: "gruen",
        staerke: "dick",
        radierModus: "punkt",
      });
    } finally {
      spy.mockRestore();
    }

    // Once storage becomes writable externally again, syncCache still detects real changes.
    localStorage.setItem(
      STIFT_WERKZEUG_KEY,
      JSON.stringify({ werkzeug: "stift", farbe: "blau", staerke: "fein", radierModus: "strich" }),
    );
    expect(leseStiftWerkzeug()).toEqual({
      werkzeug: "stift",
      farbe: "blau",
      staerke: "fein",
      radierModus: "strich",
    });
  });
});

describe("SW4 UI: SchreibLeinwand hardware eraser button, palm cooldown, toolbar, highlighter, erasers & persistence", () => {
  let host: HTMLDivElement;
  let root: Root;
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origGetRect = HTMLElement.prototype.getBoundingClientRect;
  const origClientW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const origClientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");

  beforeEach(() => {
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
    invokeMock.mockReset().mockResolvedValue(null);
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => makeCtx() as unknown as CanvasRenderingContext2D,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList?.contains("sb-flaeche") || this.tagName === "CANVAS") return 400;
        return origClientW?.get ? origClientW.get.call(this) : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList?.contains("sb-flaeche") || this.tagName === "CANVAS") return 566;
        return origClientH?.get ? origClientH.get.call(this) : 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.classList?.contains("sb-flaeche") || this.tagName === "CANVAS") {
        return { top: 0, left: 0, bottom: 566, right: 400, width: 400, height: 566, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      return origGetRect.call(this);
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await act(async () => root.unmount());
    host.remove();
    HTMLCanvasElement.prototype.getContext = origGetContext;
    HTMLElement.prototype.getBoundingClientRect = origGetRect;
    if (origClientW) Object.defineProperty(HTMLElement.prototype, "clientWidth", origClientW);
    else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    if (origClientH) Object.defineProperty(HTMLElement.prototype, "clientHeight", origClientH);
    else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
  });

  const liveCanvas = () => host.querySelector<HTMLCanvasElement>('canvas[data-layer="live"]')!;
  const flaeche = () => host.querySelector<HTMLDivElement>(".sb-flaeche")!;
  const toolBtn = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>(".sb-werkzeugwahl button")].find((b) => b.textContent === label)!;

  it("temporarily switches to eraser on pen tail/barrel button (buttons & 32 / button === 5) and restores previous tool on release", async () => {
    await act(async () => root.render(<SchreibLeinwand blattId="SW4_ERASER" autosaveMs={0} />));

    // Switch to Textmarker first to verify return restores Marker (not hardcoded Stift).
    await act(async () => toolBtn("Marker").click());
    expect(toolBtn("Marker").getAttribute("aria-pressed")).toBe("true");
    expect(flaeche().dataset.werkzeug).toBe("marker");

    // Draw a marker stroke.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 50, clientY: 100 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 150, clientY: 100 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 150, clientY: 100 }));
    });
    expect(ladeSchreibblatt("SW4_ERASER").seiten[0].striche).toHaveLength(1);
    expect(ladeSchreibblatt("SW4_ERASER").seiten[0].striche[0].art).toBe("marker");

    // Press pen eraser end (button === 5, buttons & 32): toolbar temporarily highlights Radierer and erases stroke.
    await act(async () => {
      liveCanvas().dispatchEvent(
        makePointer("pointerdown", { pointerType: "pen", button: 5, buttons: 32, clientX: 100, clientY: 95 }),
      );
    });
    expect(toolBtn("Radierer").getAttribute("aria-pressed")).toBe("true");
    expect(toolBtn("Marker").getAttribute("aria-pressed")).toBe("false");
    expect(flaeche().dataset.werkzeug).toBe("radierer");
    expect(flaeche().dataset.tempRadierer).toBe("true");

    await act(async () => {
      liveCanvas().dispatchEvent(
        makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 32, clientX: 100, clientY: 105 }),
      );
    });
    expect(ladeSchreibblatt("SW4_ERASER").seiten[0].striche).toHaveLength(0);

    // Release pen eraser: automatically restores previous tool ("Marker") without overwriting persisted selection.
    await act(async () => {
      liveCanvas().dispatchEvent(
        makePointer("pointerup", { pointerType: "pen", button: 5, buttons: 0, clientX: 100, clientY: 105 }),
      );
    });
    expect(toolBtn("Marker").getAttribute("aria-pressed")).toBe("true");
    expect(toolBtn("Radierer").getAttribute("aria-pressed")).toBe("false");
    expect(flaeche().dataset.werkzeug).toBe("marker");
    expect(flaeche().dataset.tempRadierer).toBeUndefined();
    expect(leseStiftWerkzeug().werkzeug).toBe("marker");

    // Hovering with barrel/eraser button held (buttons & 32) previews eraser and restores Marker on release.
    await act(async () => {
      liveCanvas().dispatchEvent(
        makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 32, clientX: 110, clientY: 110 }),
      );
    });
    expect(flaeche().dataset.werkzeug).toBe("radierer");
    expect(flaeche().dataset.tempRadierer).toBe("true");
    await act(async () => {
      liveCanvas().dispatchEvent(
        makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 0, clientX: 112, clientY: 110 }),
      );
    });
    expect(flaeche().dataset.werkzeug).toBe("marker");
    expect(flaeche().dataset.tempRadierer).toBeUndefined();
    expect(istImHandballenCooldown(Date.now() + PALM_COOLDOWN_MS + 50)).toBe(false);
  });

  it("releases canvas pen contact cleanly on hover release, pointerleave, blur, sheet switch, and unmount without restarting cooldown on plain hover", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(<SchreibLeinwand blattId="SW4_CANVAS_HOVER" autosaveMs={0} />));

    // Plain pen hover (buttons: 0) must not start palm cooldown.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 0, clientX: 50, clientY: 50 }));
      liveCanvas().dispatchEvent(makePointer("pointerout", { pointerType: "pen", button: -1, buttons: 0, clientX: 500, clientY: 50, relatedTarget: document.body }));
    });
    expect(istImHandballenCooldown()).toBe(false);

    // (a) Barrel button pressed in hover (buttons: 32) and released in hover (buttons: 0).
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 32, clientX: 60, clientY: 60 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 0, clientX: 62, clientY: 60 }));
    });
    expect(istImHandballenCooldown()).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(PALM_COOLDOWN_MS + 50);
    });
    expect(istImHandballenCooldown()).toBe(false);

    // Subsequent plain hover after cooldown expired must not restart cooldown.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 0, clientX: 64, clientY: 60 }));
    });
    expect(istImHandballenCooldown()).toBe(false);

    // (b) Barrel button held in hover (buttons: 2) and pen leaves canvas without releasing button.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 2, clientX: 70, clientY: 70 }));
    });
    expect(flaeche().dataset.tempRadierer).toBe("true");
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerout", { pointerType: "pen", button: -1, buttons: 2, clientX: 500, clientY: 70, relatedTarget: document.body }));
    });
    expect(flaeche().dataset.tempRadierer).toBeUndefined();
    await act(async () => {
      vi.advanceTimersByTime(PALM_COOLDOWN_MS + 50);
    });
    expect(istImHandballenCooldown()).toBe(false);

    // (c) Window blur during active canvas pen contact.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", button: 0, buttons: 1, clientX: 80, clientY: 80 }));
      window.dispatchEvent(new Event("blur"));
    });
    await act(async () => {
      vi.advanceTimersByTime(PALM_COOLDOWN_MS + 50);
    });
    expect(istImHandballenCooldown()).toBe(false);

    // (d) blattId switch during active canvas pen contact.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", button: 0, buttons: 1, clientX: 80, clientY: 80 }));
    });
    await act(async () => root.render(<SchreibLeinwand blattId="SW4_CANVAS_HOVER_2" autosaveMs={0} />));
    await act(async () => {
      vi.advanceTimersByTime(PALM_COOLDOWN_MS + 50);
    });
    expect(istImHandballenCooldown()).toBe(false);

    // (e) Unmount during active canvas pen contact.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", button: 0, buttons: 1, clientX: 80, clientY: 80 }));
    });
    await act(async () => root.unmount());
    await act(async () => {
      vi.advanceTimersByTime(PALM_COOLDOWN_MS + 50);
    });
    expect(istImHandballenCooldown()).toBe(false);
    // Re-create root so afterEach unmount stays clean.
    root = createRoot(host);
  });

  it("exits temporary barrel-button eraser immediately when releasing barrel button while pen tip stays down (buttons 1 -> 3 -> 1)", async () => {
    await act(async () => root.render(<SchreibLeinwand blattId="SW4_MIDSTROKE" autosaveMs={0} />));

    // Draw two existing strokes: stroke A at y=100, stroke B at y=200.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 40, clientY: 100 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 160, clientY: 100 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 160, clientY: 100 }));
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 40, clientY: 200 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 160, clientY: 200 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 160, clientY: 200 }));
    });
    expect(ladeSchreibblatt("SW4_MIDSTROKE").seiten[0].striche).toHaveLength(2);

    // Start a third stroke with tip down (buttons: 1) at y=300.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", button: 0, buttons: 1, clientX: 40, clientY: 300 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 1, clientX: 80, clientY: 300 }));
    });

    // Press barrel button mid-stroke (buttons: 3 = tip + barrel): commits stroke 3, switches to temp eraser, erases stroke A at y=100.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 3, clientX: 100, clientY: 95 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 3, clientX: 100, clientY: 105 }));
    });
    expect(flaeche().dataset.werkzeug).toBe("radierer");
    expect(flaeche().dataset.tempRadierer).toBe("true");
    // Stroke 3 committed (+1) and stroke A erased (-1) -> 2 strokes remain (stroke B + stroke 3).
    expect(ladeSchreibblatt("SW4_MIDSTROKE").seiten[0].striche).toHaveLength(2);

    // Release barrel button while pen tip stays on screen (buttons: 1) and move over stroke B at y=200.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 1, clientX: 100, clientY: 195 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 1, clientX: 100, clientY: 205 }));
    });
    expect(flaeche().dataset.werkzeug).toBe("stift");
    expect(flaeche().dataset.tempRadierer).toBeUndefined();
    expect(toolBtn("Stift").getAttribute("aria-pressed")).toBe("true");
    // Stroke B must NOT be erased!
    expect(ladeSchreibblatt("SW4_MIDSTROKE").seiten[0].striche).toHaveLength(2);

    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerup", { pointerType: "pen", button: 0, buttons: 0, clientX: 100, clientY: 205 }));
    });
  });

  it("exposes 5 pen colors, 3 stroke widths, highlighter, stroke/point eraser toggle, Ctrl+Z/Ctrl+Y, and persists tool choices across remount", async () => {
    await act(async () => root.render(<SchreibLeinwand blattId="SW4_BAR" autosaveMs={0} />));

    // Verify 5 colors, 3 widths, 4 tools (Stift, Marker, Radierer, Auswahl), and 2 eraser modes (Strich, Punkt).
    expect(host.querySelectorAll(".sb-farbwahl button")).toHaveLength(5);
    expect(host.querySelectorAll(".sb-staerkewahl button")).toHaveLength(3);
    expect(host.querySelectorAll(".sb-werkzeugwahl button")).toHaveLength(4);
    expect(host.querySelectorAll(".sb-radierwahl button")).toHaveLength(2);

    // Select Blau + Dick and draw a stroke.
    const blauBtn = host.querySelector<HTMLButtonElement>('.sb-farbwahl button[data-farbe="blau"]')!;
    const dickBtn = host.querySelector<HTMLButtonElement>('.sb-staerkewahl button[data-staerke="dick"]')!;
    await act(async () => {
      blauBtn.click();
      dickBtn.click();
    });
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 20, clientY: 100 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 220, clientY: 100 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 220, clientY: 100 }));
    });
    const strich1 = ladeSchreibblatt("SW4_BAR").seiten[0].striche[0];
    expect(strich1.farbe).toBe("blau");
    expect(strich1.basisBreite).toBe(4);
    expect(strich1.art).toBeUndefined();

    // Switch to Bereichs-Radierer and erase only the middle of the horizontal stroke -> splits into 2 strokes!
    const punktBtn = host.querySelector<HTMLButtonElement>('.sb-radierwahl button[data-radier-modus="punkt"]')!;
    await act(async () => {
      toolBtn("Radierer").click();
      punktBtn.click();
    });
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 120, clientY: 95 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 120, clientY: 105 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 120, clientY: 105 }));
    });
    expect(ladeSchreibblatt("SW4_BAR").seiten[0].striche).toHaveLength(2);

    // Ctrl+Z undoes the point erase (restores single intact stroke), Ctrl+Y redoes it (2 split strokes).
    const wurzel = host.querySelector<HTMLElement>(".sb-wurzel")!;
    await act(async () => {
      wurzel.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" }));
    });
    expect(ladeSchreibblatt("SW4_BAR").seiten[0].striche).toHaveLength(1);
    await act(async () => {
      wurzel.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "y" }));
    });
    expect(ladeSchreibblatt("SW4_BAR").seiten[0].striche).toHaveLength(2);

    // Switch to Strich-Radierer and erase the first fragment completely.
    const strichBtn = host.querySelector<HTMLButtonElement>('.sb-radierwahl button[data-radier-modus="strich"]')!;
    await act(async () => strichBtn.click());
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 40, clientY: 95 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 40, clientY: 105 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 40, clientY: 105 }));
    });
    expect(ladeSchreibblatt("SW4_BAR").seiten[0].striche).toHaveLength(1);

    // Select Grün + Fein + Marker, unmount, remount -> tool selection persists per user!
    const gruenBtn = host.querySelector<HTMLButtonElement>('.sb-farbwahl button[data-farbe="gruen"]')!;
    const feinBtn = host.querySelector<HTMLButtonElement>('.sb-staerkewahl button[data-staerke="fein"]')!;
    await act(async () => {
      toolBtn("Marker").click();
      gruenBtn.click();
      feinBtn.click();
      punktBtn.click();
    });
    await act(async () => root.unmount());

    root = createRoot(host);
    await act(async () => root.render(<SchreibLeinwand blattId="SW4_BAR_2" autosaveMs={0} />));
    expect(toolBtn("Marker").getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector(".sb-farbwahl")?.getAttribute("data-marker")).toBe("true");
    expect(host.querySelector('.sb-farbwahl button[data-farbe="ink"]')?.getAttribute("aria-label")).toBe("Stiftfarbe: Gelb");
    expect(host.querySelector('.sb-farbwahl button[data-farbe="gruen"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector('.sb-staerkewahl button[data-staerke="fein"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector('.sb-radierwahl button[data-radier-modus="punkt"]')?.getAttribute("aria-pressed")).toBe("true");

    // Clicking toolbar controls still updates React state even when localStorage.setItem fails.
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    try {
      await act(async () => {
        toolBtn("Stift").click();
        host.querySelector<HTMLButtonElement>('.sb-farbwahl button[data-farbe="rot"]')!.click();
      });
      expect(toolBtn("Stift").getAttribute("aria-pressed")).toBe("true");
      expect(host.querySelector('.sb-farbwahl button[data-farbe="rot"]')?.getAttribute("aria-pressed")).toBe("true");
    } finally {
      spy.mockRestore();
    }
  });

  it("blocks touch pointers on canvas and parent Loesungsblatt during pen contact and 400 ms cooldown (no pan/zoom or stray strokes)", async () => {
    vi.useFakeTimers();
    const blatt: Loesungsblatt = { id: "LB_PALM", titel: "Aufgabe 1", sprache: "de", fassung: 1, abschnitte: [] };
    invokeMock.mockImplementation(async (cmd) => (cmd === "loesungsblatt_lesen" ? blatt : null));

    const parentDown = vi.fn();
    await act(async () =>
      root.render(
        <div onPointerDown={parentDown}>
          <LoesungsblattKachel
            el={{ art: "loesungsblatt", id: "L_PALM", ziel: "LB_PALM", x: 0, y: 0, b: 40, h: 60 }}
            style={{ width: 400 }}
          />
        </div>,
      ),
    );
    await vi.waitFor(() => expect(host.querySelector(".lb-schreibblatt-knopf")).not.toBeNull());

    // Open writing sheet on Loesungsblatt -> marks tile with data-stift-aktiv="true" (touch-action: none).
    await act(async () => host.querySelector<HTMLButtonElement>(".lb-schreibblatt-knopf")!.click());
    const tile = host.querySelector<HTMLDivElement>(".brett-loesungsblatt")!;
    expect(tile.dataset.stiftAktiv).toBe("true");

    // Draw with pen -> enters pen contact and starts 400 ms cooldown on lift.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", clientX: 30, clientY: 40 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", clientX: 80, clientY: 40 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { pointerType: "pen", clientX: 80, clientY: 40 }));
    });
    expect(ladeSchreibblatt("LB_PALM").seiten[0].striche).toHaveLength(0); // debounced not flushed yet

    // Touch event within 200 ms cooldown on canvas: prevented and does NOT create a stroke.
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    const touchOnCanvas = makePointer("pointerdown", { pointerType: "touch", pointerId: 2, clientX: 120, clientY: 120 });
    await act(async () => {
      liveCanvas().dispatchEvent(touchOnCanvas);
    });
    expect(touchOnCanvas.defaultPrevented).toBe(true);

    // Touch event within cooldown on parent Loesungsblatt area: prevented and blocked from bubbling to board pan!
    parentDown.mockClear();
    const touchOnSheet = makePointer("pointerdown", { pointerType: "touch", pointerId: 3, clientX: 10, clientY: 10 });
    await act(async () => {
      tile.dispatchEvent(touchOnSheet);
    });
    expect(touchOnSheet.defaultPrevented).toBe(true);
    expect(parentDown).not.toHaveBeenCalled();

    // After 400 ms cooldown expires (t+250ms more = 450ms total), touch on non-canvas Loesungsblatt area is allowed to bubble again.
    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    const touchAfterCooldown = makePointer("pointerdown", { pointerType: "touch", pointerId: 4, clientX: 10, clientY: 10 });
    await act(async () => {
      tile.dispatchEvent(touchAfterCooldown);
    });
    expect(touchAfterCooldown.defaultPrevented).toBe(false);
    expect(parentDown).toHaveBeenCalledTimes(1);
  });

  it("does not lock touch pan/zoom on pen hover (buttons: 0) or pen drag-off without pointerup on Loesungsblatt", async () => {
    vi.useFakeTimers();
    const blatt: Loesungsblatt = { id: "LB_HOVER", titel: "Aufgabe 2", sprache: "de", fassung: 1, abschnitte: [] };
    invokeMock.mockImplementation(async (cmd) => (cmd === "loesungsblatt_lesen" ? blatt : null));

    const parentDown = vi.fn();
    await act(async () =>
      root.render(
        <div onPointerDown={parentDown}>
          <LoesungsblattKachel
            el={{ art: "loesungsblatt", id: "L_HOVER", ziel: "LB_HOVER", x: 0, y: 0, b: 40, h: 60 }}
            style={{ width: 400 }}
          />
        </div>,
      ),
    );
    await vi.waitFor(() => expect(host.querySelector(".lb-schreibblatt-knopf")).not.toBeNull());
    await act(async () => host.querySelector<HTMLButtonElement>(".lb-schreibblatt-knopf")!.click());
    const tile = host.querySelector<HTMLDivElement>(".brett-loesungsblatt")!;

    // (a) Pen hovers over HTML area of Loesungsblatt (buttons: 0) and moves away without touching down.
    await act(async () => {
      tile.dispatchEvent(makePointer("pointermove", { pointerType: "pen", button: -1, buttons: 0, clientX: 15, clientY: 15 }));
      tile.dispatchEvent(makePointer("pointerout", { pointerType: "pen", button: -1, buttons: 0, clientX: 0, clientY: 0, relatedTarget: document.body }));
    });
    expect(istImHandballenCooldown()).toBe(false);
    const touchAfterHover = makePointer("pointerdown", { pointerType: "touch", pointerId: 10, clientX: 15, clientY: 15 });
    await act(async () => {
      tile.dispatchEvent(touchAfterHover);
    });
    expect(touchAfterHover.defaultPrevented).toBe(false);
    expect(parentDown).toHaveBeenCalledTimes(1);

    // (b) Pen presses on HTML area of Loesungsblatt, drags off the tile (pointerout -> React onPointerLeave) and lifts outside.
    await act(async () => {
      tile.dispatchEvent(makePointer("pointerdown", { pointerType: "pen", button: 0, buttons: 1, clientX: 15, clientY: 15 }));
      tile.dispatchEvent(makePointer("pointerout", { pointerType: "pen", button: -1, buttons: 1, clientX: 500, clientY: 15, relatedTarget: document.body }));
    });
    // Still within 400 ms cooldown right after leaving, then expires cleanly.
    await act(async () => {
      vi.advanceTimersByTime(PALM_COOLDOWN_MS + 50);
    });
    expect(istImHandballenCooldown()).toBe(false);
    parentDown.mockClear();
    const touchAfterLeave = makePointer("pointerdown", { pointerType: "touch", pointerId: 11, clientX: 15, clientY: 15 });
    await act(async () => {
      tile.dispatchEvent(touchAfterLeave);
    });
    expect(touchAfterLeave.defaultPrevented).toBe(false);
    expect(parentDown).toHaveBeenCalledTimes(1);

    // (c) Pen presses on HTML area and lifts on window without pointerleave firing on the tile.
    await act(async () => {
      tile.dispatchEvent(makePointer("pointerdown", { pointerType: "pen", button: 0, buttons: 1, clientX: 15, clientY: 15 }));
      window.dispatchEvent(makePointer("pointerup", { pointerType: "pen", button: 0, buttons: 0, clientX: 500, clientY: 15 }));
    });
    await act(async () => {
      vi.advanceTimersByTime(PALM_COOLDOWN_MS + 50);
    });
    expect(istImHandballenCooldown()).toBe(false);
    parentDown.mockClear();
    const touchAfterWindowUp = makePointer("pointerdown", { pointerType: "touch", pointerId: 12, clientX: 15, clientY: 15 });
    await act(async () => {
      tile.dispatchEvent(touchAfterWindowUp);
    });
    expect(touchAfterWindowUp.defaultPrevented).toBe(false);
    expect(parentDown).toHaveBeenCalledTimes(1);
  });
});
