// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  NUR_STIFT_KEY,
  abonniereHandballen,
  coalescedEvents,
  extractWorldPoints,
  handballenStand,
  isStylusEraser,
  istStiftErkannt,
  leereHandballenFuerTest,
  leseNurStift,
  meldeStiftErkannt,
  normalizePressure,
  nurStiftTooltip,
  pressureWidth,
  setzeNurStift,
  shouldIgnoreDrawingPointer,
  strokeBoardWidth,
  zeigerWerkzeug,
  type ZeigerProbe,
} from "./eingabe";
import {
  hasVariablePressure,
  hitTestStrokes,
  pointToSegmentDistance,
  segmentToSegmentDistance,
  smoothPressureSegments,
  smoothSvgPath,
  strokeHitTest,
} from "./glaettung";
import {
  istDuplizierTaste,
  istLoeschTaste,
  pfeilRichtung,
  stiftFarbKuerzel,
  stiftWerkzeugKuerzel,
  verlaufKuerzel,
} from "./verlauf";

describe("Stylus input: getCoalescedEvents, pressure curve, palm rejection, Windows Ink buttons", () => {
  beforeEach(() => {
    localStorage.clear();
    leereHandballenFuerTest();
  });

  afterEach(() => {
    localStorage.clear();
    leereHandballenFuerTest();
  });

  it("extracts high-frequency samples via getCoalescedEvents and falls back cleanly when absent, empty or throwing", () => {
    const s1: ZeigerProbe = { clientX: 10, clientY: 20, pressure: 0.25, pointerType: "pen" };
    const s2: ZeigerProbe = { clientX: 15, clientY: 25, pressure: 0.75, pointerType: "pen" };
    const withCoalesced: ZeigerProbe = {
      clientX: 15,
      clientY: 25,
      pressure: 0.75,
      pointerType: "pen",
      getCoalescedEvents: () => [s1, s2],
    };
    expect(coalescedEvents(withCoalesced)).toEqual([s1, s2]);

    const pts = extractWorldPoints(withCoalesced, (x, y) => [x * 2, y * 2]);
    expect(pts).toEqual([
      { x: 20, y: 40, pressure: 0.25 },
      { x: 30, y: 50, pressure: 0.75 },
    ]);

    // Missing getCoalescedEvents falls back to the event itself.
    const plain: ZeigerProbe = { clientX: 5, clientY: 7, pressure: 0.6, pointerType: "pen" };
    expect(coalescedEvents(plain)).toEqual([plain]);

    // Empty coalesced list falls back to the event itself.
    const empty: ZeigerProbe = { ...plain, getCoalescedEvents: () => [] };
    expect(coalescedEvents(empty)).toEqual([empty]);

    // Throwing getCoalescedEvents falls back to the event itself.
    const throwing: ZeigerProbe = {
      ...plain,
      getCoalescedEvents: () => {
        throw new Error("unsupported");
      },
    };
    expect(coalescedEvents(throwing)).toEqual([throwing]);
  });

  it("scales pen stroke width monotonically with pressure and falls back to base width for mouse or 0 / 0.5", () => {
    expect(normalizePressure(0, "pen")).toBe(0.5);
    expect(normalizePressure(0.5, "pen")).toBe(0.5);
    expect(normalizePressure(Number.NaN, "pen")).toBe(0.5);
    expect(normalizePressure(undefined, "pen")).toBe(0.5);
    expect(normalizePressure(0.9, "mouse")).toBe(0.5);
    expect(normalizePressure(0.8, "touch")).toBe(0.5);
    expect(normalizePressure(1.4, "pen")).toBe(1);
    expect(normalizePressure(0.25, "pen")).toBe(0.25);

    // Fallback widths for mouse, pressure 0, and pressure 0.5.
    expect(pressureWidth(0, "pen", 2)).toBe(2);
    expect(pressureWidth(0.5, "pen", 2)).toBe(2);
    expect(pressureWidth(0.9, "mouse", 2)).toBe(2);
    expect(pressureWidth(undefined, "mouse", 2)).toBe(2);

    // Monotonic scaling for real stylus pressure.
    const light = pressureWidth(0.1, "pen", 2);
    const mid = pressureWidth(0.5, "pen", 2);
    const heavy = pressureWidth(0.9, "pen", 2);
    const max = pressureWidth(1.0, "pen", 2);
    expect(light).toBeGreaterThan(0.9);
    expect(light).toBeLessThan(mid);
    expect(mid).toBe(2);
    expect(heavy).toBeGreaterThan(mid);
    expect(max).toBeCloseTo(4, 5);

    // Board width stays within lern-core bounds [0.1, 10.0] and is omitted for mouse / default pressure.
    expect(strokeBoardWidth([{ x: 0, y: 0, pressure: 0.9 }], "mouse")).toBeUndefined();
    expect(strokeBoardWidth([{ x: 0, y: 0, pressure: 0.5 }], "pen")).toBeUndefined();
    expect(strokeBoardWidth([{ x: 0, y: 0, pressure: 1.0 }], "pen", 0.2)).toBe(0.4);
    expect(strokeBoardWidth([{ x: 0, y: 0, pressure: 0.01 }], "pen", 0.2)).toBeGreaterThanOrEqual(0.1);
  });

  it("handles automatic palm rejection once pen is detected and manual 'Nur Stift' toggle with persistence", () => {
    // Initially neither pen-only nor pen detected: touch is allowed.
    expect(leseNurStift()).toBe(false);
    expect(istStiftErkannt()).toBe(false);
    expect(shouldIgnoreDrawingPointer("touch", handballenStand())).toBe(false);
    expect(shouldIgnoreDrawingPointer("pen", handballenStand())).toBe(false);
    expect(shouldIgnoreDrawingPointer("mouse", handballenStand())).toBe(false);

    // Automatic: once pen is seen, touch is ignored while pen and mouse still work.
    const listener = vi.fn();
    const unsub = abonniereHandballen(listener);
    meldeStiftErkannt();
    expect(istStiftErkannt()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(shouldIgnoreDrawingPointer("touch", handballenStand())).toBe(true);
    expect(shouldIgnoreDrawingPointer("pen", handballenStand())).toBe(false);
    expect(shouldIgnoreDrawingPointer("mouse", handballenStand())).toBe(false);
    expect(nurStiftTooltip(handballenStand())).toContain("automatischer Handballenschutz");

    // Manual toggle persists to localStorage and works even before any pen was detected.
    leereHandballenFuerTest();
    expect(istStiftErkannt()).toBe(false);
    setzeNurStift(true);
    expect(leseNurStift()).toBe(true);
    expect(localStorage.getItem(NUR_STIFT_KEY)).toBe("an");
    expect(shouldIgnoreDrawingPointer("touch", handballenStand())).toBe(true);
    expect(shouldIgnoreDrawingPointer("pen", handballenStand())).toBe(false);

    setzeNurStift(false);
    expect(leseNurStift()).toBe(false);
    expect(localStorage.getItem(NUR_STIFT_KEY)).toBe("aus");
    expect(shouldIgnoreDrawingPointer("touch", handballenStand())).toBe(false);
    unsub();
  });

  it("detects Windows Ink stylus tail eraser (button 5 / buttons 32) and pen side button (buttons 2 / button 2)", () => {
    // Eraser end (tail): button === 5 or buttons & 32.
    expect(isStylusEraser({ pointerType: "pen", button: 5, buttons: 0 })).toBe(true);
    expect(isStylusEraser({ pointerType: "pen", button: -1, buttons: 32 })).toBe(true);
    expect(isStylusEraser({ pointerType: "pen", button: 0, buttons: 33 })).toBe(true);

    // Pen barrel / side button: buttons & 2 or button === 2 ONLY for pen.
    expect(isStylusEraser({ pointerType: "pen", button: 2, buttons: 2 })).toBe(true);
    expect(isStylusEraser({ pointerType: "pen", button: -1, buttons: 2 })).toBe(true);
    expect(isStylusEraser({ pointerType: "pen", button: 0, buttons: 3 })).toBe(true);

    // Mouse right-click must NOT trigger stylus eraser.
    expect(isStylusEraser({ pointerType: "mouse", button: 2, buttons: 2 })).toBe(false);
    expect(isStylusEraser({ pointerType: "touch", button: 2, buttons: 2 })).toBe(false);

    // Normal pen tip must NOT trigger eraser.
    expect(isStylusEraser({ pointerType: "pen", button: 0, buttons: 1 })).toBe(false);
  });

  it("resolves effective whiteboard tool by pointerType (pen draws, mouse selects/moves when stylus is active)", () => {
    const ohneStift = { nurStift: false, stiftErkannt: false };
    const mitStift = { nurStift: false, stiftErkannt: true };
    const nurStift = { nurStift: true, stiftErkannt: false };

    // Pen draws directly in schieben mode on editable boards, never on read-only boards.
    expect(zeigerWerkzeug("schieben", "pen", true, ohneStift)).toBe("stift");
    expect(zeigerWerkzeug("schieben", "pen", false, mitStift)).toBe("schieben");

    // Explicit non-schieben tools stay intact for pen (e.g. eraser, laser pointer, connect).
    expect(zeigerWerkzeug("radierer", "pen", true, mitStift)).toBe("radierer");
    expect(zeigerWerkzeug("zeigen", "pen", true, mitStift)).toBe("zeigen");
    expect(zeigerWerkzeug("verbinden", "pen", true, mitStift)).toBe("verbinden");
    expect(zeigerWerkzeug("text", "pen", true, mitStift)).toBe("text");
    expect(zeigerWerkzeug("formel", "pen", true, mitStift)).toBe("formel");

    // Mouse selects/moves in schieben mode, and also in stift mode once a pen is known or "Nur Stift" is on.
    expect(zeigerWerkzeug("schieben", "mouse", true, ohneStift)).toBe("schieben");
    expect(zeigerWerkzeug("stift", "mouse", true, mitStift)).toBe("schieben");
    expect(zeigerWerkzeug("stift", "mouse", true, nurStift)).toBe("schieben");

    // Without pen detection / "Nur Stift", mouse (and empty pointerType in jsdom/happy-dom) can still draw in stift mode.
    expect(zeigerWerkzeug("stift", "mouse", true, ohneStift)).toBe("stift");
    expect(zeigerWerkzeug("stift", "", true, ohneStift)).toBe("stift");
    expect(zeigerWerkzeug("stift", undefined, true, ohneStift)).toBe("stift");

    // Touch keeps toolbar tool (palm rejection is handled by shouldIgnoreDrawingPointer).
    expect(zeigerWerkzeug("schieben", "touch", true, mitStift)).toBe("schieben");
    expect(zeigerWerkzeug("stift", "touch", true, ohneStift)).toBe("stift");
  });
});

describe("Smoothing (quadratic Bézier / midpoint) & stroke hit-testing", () => {
  it("builds exact SVG paths for 0, 1, 2, 3 and many points with midpoint quadratic Bézier smoothing", () => {
    expect(smoothSvgPath([])).toBe("");
    expect(smoothSvgPath([[5, 6]])).toBe("M5,6z");
    expect(smoothSvgPath([[7, 8], [9, 9.5]], 10, 7, 8)).toBe("M0,0L20,15");
    expect(smoothSvgPath([[0, 0], [10, 20], [20, 0]])).toBe("M0,0Q10,20 20,0");

    const multi = smoothSvgPath([
      [0, 0],
      [10, 20],
      [20, 20],
      [30, 0],
    ]);
    expect(multi).toBe("M0,0L5,10Q10,20 15,20Q20,20 25,10L30,0");
  });

  it("generates pressure-modulated quadratic Bézier segments when pen pressure varies", () => {
    const varied = [
      { x: 0, y: 0, pressure: 0.2 },
      { x: 10, y: 10, pressure: 0.6 },
      { x: 20, y: 0, pressure: 0.9 },
      { x: 30, y: 10, pressure: 0.4 },
    ];
    expect(hasVariablePressure(varied, "pen")).toBe(true);
    expect(hasVariablePressure(varied, "mouse")).toBe(false);
    expect(
      hasVariablePressure(
        [
          { x: 0, y: 0, pressure: 0.5 },
          { x: 10, y: 10, pressure: 0.5 },
        ],
        "pen",
      ),
    ).toBe(false);

    const segs = smoothPressureSegments(varied, "pen", 2);
    expect(segs.length).toBe(4);
    expect(segs[0].d).toBe("M0,0L5,5");
    expect(segs[1].d).toBe("M5,5Q10,10 15,5");
    expect(segs[2].d).toBe("M15,5Q20,0 25,5");
    expect(segs[3].d).toBe("M25,5L30,10");
    // Width at peak pressure (0.9) is wider than at initial light pressure.
    expect(segs[2].width).toBeGreaterThan(segs[0].width);
  });

  it("accurately computes point-to-segment, segment-to-segment, and swept stroke hit tests", () => {
    expect(pointToSegmentDistance(5, 3, 0, 0, 10, 0)).toBeCloseTo(3, 5);
    expect(pointToSegmentDistance(-4, 3, 0, 0, 10, 0)).toBeCloseTo(5, 5);
    expect(pointToSegmentDistance(3, 4, 0, 0, 0, 0)).toBeCloseTo(5, 5);

    // Crossing segments have distance 0 (catches fast eraser sweeps crossing a thin stroke).
    expect(segmentToSegmentDistance([0, 5], [10, 5], [5, 0], [5, 10])).toBe(0);
    // Parallel segments separated by 4 units.
    expect(segmentToSegmentDistance([0, 0], [10, 0], [0, 4], [10, 4])).toBeCloseTo(4, 5);

    // Single-point dot stroke.
    expect(strokeHitTest([5, 5], [5, 5], [[5.5, 5]], 1)).toBe(true);
    expect(strokeHitTest([5, 5], [5, 5], [[10, 10]], 1)).toBe(false);
    expect(strokeHitTest([0, 0], [1, 1], [], 5)).toBe(false);

    // Multi-stroke sweep hit-test.
    const strokes = [
      { id: "s1", punkte: [[0, 10], [20, 10]] as [number, number][], breite: 0.2 },
      { id: "s2", punkte: [[0, 50], [20, 50]] as [number, number][], breite: 0.2 },
      { id: "s3", punkte: [[10, 0], [10, 20]] as [number, number][], breite: 0.8 },
    ];
    // Fast diagonal sweep crossing s1 and s3, nowhere near s2.
    const hit = hitTestStrokes([5, 5], [15, 15], strokes, 1.0);
    expect(hit.map((s) => s.id)).toEqual(["s1", "s3"]);
  });
});

describe("Undo / Redo keyboard shortcuts", () => {
  it("maps Ctrl/Cmd+Z to undo and Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z to redo", () => {
    const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
      verlaufKuerzel({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: k, ...mods });

    expect(key("z")).toBe("undo");
    expect(key("Z")).toBe("undo");
    expect(key("z", { shiftKey: true })).toBe("redo");
    expect(key("Z", { shiftKey: true })).toBe("redo");
    expect(key("y")).toBe("redo");
    expect(key("Y")).toBe("redo");
    expect(key("z", { ctrlKey: false, metaKey: true })).toBe("undo");
    expect(key("y", { ctrlKey: false, metaKey: true })).toBe("redo");
    expect(key("z", { ctrlKey: false, metaKey: false })).toBeNull();
    expect(key("z", { altKey: true })).toBeNull();
    expect(key("y", { shiftKey: true })).toBeNull();
    expect(key("z", { isComposing: true })).toBeNull();
    expect(key("z", { defaultPrevented: true })).toBeNull();
    expect(key("z", { getModifierState: (m: string) => m === "AltGraph" })).toBeNull();
  });

  it("blocks single-key sheet shortcuts inside CodeMirror (.cm-editor) widgets and role=textbox (#3024)", () => {
    const cm = document.createElement("div");
    cm.className = "cm-editor";
    const widget = document.createElement("span");
    cm.appendChild(widget);
    const textbox = document.createElement("div");
    textbox.setAttribute("role", "textbox");
    const ev = (key: string, target: EventTarget, extra: Partial<KeyboardEvent> = {}) => ({
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      key,
      target,
      ...extra,
    });
    for (const target of [widget, textbox]) {
      expect(stiftWerkzeugKuerzel(ev("s", target))).toBeNull();
      expect(stiftFarbKuerzel(ev("1", target))).toBeNull();
      expect(istLoeschTaste(ev("Backspace", target))).toBe(false);
      expect(istDuplizierTaste(ev("d", target, { ctrlKey: true }))).toBe(false);
      expect(pfeilRichtung(ev("ArrowLeft", target))).toBeNull();
    }
  });
});
