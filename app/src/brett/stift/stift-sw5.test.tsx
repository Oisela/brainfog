// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leereHandballenFuerTest } from "./eingabe";
import {
  STANDARD_GLAETTUNG_ALPHA,
  WINKEL_SNAP_GRAD,
  glaetteStiftPunkt,
  glaetteStrichPunkte,
  rasteGeradeAufWinkel,
} from "./glaettung";
import { ladeSchreibblatt } from "./seiten";
import { stiftWerkzeugKuerzel } from "./verlauf";
import { leereStiftWerkzeugFuerTest, leseStiftWerkzeug } from "./werkzeug";
import { SchreibLeinwand } from "./SchreibLeinwand";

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

function makeCtx() {
  return {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt" as CanvasLineCap,
    lineJoin: "miter" as CanvasLineJoin,
    globalAlpha: 1,
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
  };
}

function makePointer(type: string, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    button: 0,
    buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    pointerType: "pen",
    pressure: type === "pointerup" ? 0 : 0.6,
    ...init,
  });
}

describe("SW5 unit: real-time smoothing, 15-degree angle snap, and tool keyboard shortcuts", () => {
  it("damps digitizer jitter without lag while preserving exact endpoints and pressure", () => {
    expect(STANDARD_GLAETTUNG_ALPHA).toBeGreaterThan(0.4);
    expect(STANDARD_GLAETTUNG_ALPHA).toBeLessThan(1);

    const p0 = { x: 10, y: 50, pressure: 0.3 };
    const p1 = { x: 20, y: 54, pressure: 0.7 };
    const smoothed = glaetteStiftPunkt(p0, p1);
    expect(smoothed.x).toBeGreaterThan(10);
    expect(smoothed.x).toBeLessThan(20);
    expect(smoothed.y).toBeGreaterThan(50);
    expect(smoothed.y).toBeLessThan(54);
    expect(smoothed.pressure).toBe(0.7);

    // alpha >= 1 passes through unchanged.
    expect(glaetteStiftPunkt(p0, p1, 1)).toBe(p1);
    // Straight horizontal line stays exact.
    expect(glaetteStiftPunkt({ x: 0, y: 50, pressure: 0.5 }, { x: 100, y: 50, pressure: 0.5 }).y).toBe(50);

    // <= 2 points stay exact.
    const two = [
      { x: 0, y: 10, pressure: 0.2 },
      { x: 50, y: 20, pressure: 0.8 },
    ];
    expect(glaetteStrichPunkte(two)).toEqual(two);

    // Alternating tremor around y=50 is strictly damped while start & end stay exact.
    const jitter = [
      { x: 0, y: 50, pressure: 0.2 },
      { x: 10, y: 54, pressure: 0.4 },
      { x: 20, y: 46, pressure: 0.6 },
      { x: 30, y: 54, pressure: 0.8 },
      { x: 40, y: 46, pressure: 0.7 },
      { x: 50, y: 50, pressure: 0.3 },
    ];
    const clean = glaetteStrichPunkte(jitter);
    expect(clean).toHaveLength(jitter.length);
    expect(clean[0]).toEqual(jitter[0]);
    expect(clean.at(-1)).toEqual(jitter.at(-1));
    expect(clean.map((p) => p.pressure)).toEqual(jitter.map((p) => p.pressure));

    const maxDev = (pts: typeof jitter) => Math.max(...pts.slice(1, -1).map((p) => Math.abs(p.y - 50)));
    expect(maxDev(clean)).toBeLessThan(maxDev(jitter));
  });

  it("snaps straight lines to 15-degree multiples while preserving length and pressure", () => {
    expect(WINKEL_SNAP_GRAD).toBe(15);
    const start = { x: 100, y: 100 };

    // Near horizontal (6° -> 0°).
    const rad6 = (6 * Math.PI) / 180;
    const h = rasteGeradeAufWinkel(start, {
      x: 100 + Math.cos(rad6) * 80,
      y: 100 + Math.sin(rad6) * 80,
      pressure: 0.4,
    });
    expect(h).toEqual({ x: 180, y: 100, pressure: 0.4 });

    // Near vertical (86° -> 90°).
    const rad86 = (86 * Math.PI) / 180;
    const v = rasteGeradeAufWinkel(start, {
      x: 100 + Math.cos(rad86) * 50,
      y: 100 + Math.sin(rad86) * 50,
      pressure: 0.9,
    });
    expect(v).toEqual({ x: 100, y: 150, pressure: 0.9 });

    // Near 45° (41° -> 45°).
    const rad41 = (41 * Math.PI) / 180;
    const diag = rasteGeradeAufWinkel(start, {
      x: 100 + Math.cos(rad41) * 100,
      y: 100 + Math.sin(rad41) * 100,
      pressure: 0.5,
    });
    const erwart = Math.round((Math.SQRT1_2 * 100) * 10) / 10;
    expect(diag.x).toBeCloseTo(100 + erwart, 1);
    expect(diag.y).toBeCloseTo(100 + erwart, 1);

    // Negative 30° (-27° -> -30°).
    const radM27 = (-27 * Math.PI) / 180;
    const m30 = rasteGeradeAufWinkel(start, {
      x: 100 + Math.cos(radM27) * 60,
      y: 100 + Math.sin(radM27) * 60,
      pressure: 0.6,
    });
    expect(Math.atan2(m30.y - 100, m30.x - 100) * (180 / Math.PI)).toBeCloseTo(-30, 0);
    expect(Math.hypot(m30.x - 100, m30.y - 100)).toBeCloseTo(60, 0);

    // Zero-length segment and disabled snap (schrittGrad <= 0) leave ziel untouched.
    const same = { x: 100, y: 100, pressure: 0.5 };
    expect(rasteGeradeAufWinkel(start, same)).toBe(same);
    const free = { x: 147, y: 113, pressure: 0.5 };
    expect(rasteGeradeAufWinkel(start, free, 0)).toBe(free);
  });

  it("maps single-key tool shortcuts only when no modifier or text field is active", () => {
    const k = (key: string, mehr: Record<string, unknown> = {}) =>
      stiftWerkzeugKuerzel({ ctrlKey: false, metaKey: false, altKey: false, key, ...mehr });

    expect(k("s")).toBe("stift");
    expect(k("S")).toBe("stift");
    expect(k("m")).toBe("marker");
    expect(k("M")).toBe("marker");
    expect(k("r")).toBe("radierer");
    expect(k("R")).toBe("radierer");
    expect(k("l")).toBe("gerade");
    expect(k("L")).toBe("gerade");
    expect(k("x")).toBeNull();

    // Modifiers / AltGr / IME composition / already prevented.
    expect(k("s", { ctrlKey: true })).toBeNull();
    expect(k("m", { metaKey: true })).toBeNull();
    expect(k("r", { altKey: true })).toBeNull();
    expect(k("l", { ctrlKey: true, altKey: true })).toBeNull();
    expect(k("s", { isComposing: true })).toBeNull();
    expect(k("r", { defaultPrevented: true })).toBeNull();

    // Focus inside text fields must never trigger tool shortcuts.
    for (const tag of ["input", "textarea", "select"]) {
      const el = document.createElement(tag);
      expect(k("r", { target: el })).toBeNull();
      expect(k("m", { target: el })).toBeNull();
    }
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(k("s", { target: editable })).toBeNull();
    expect(k("l", { target: editable })).toBeNull();
  });
});

describe("SW5 UI: Shift straight lines, Geraden-Modus toggle, 15° snap toggle, and tool shortcuts", () => {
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
  const wurzel = () => host.querySelector<HTMLElement>(".sb-wurzel")!;
  const flaeche = () => host.querySelector<HTMLDivElement>(".sb-flaeche")!;
  const geradeBtn = () => host.querySelector<HTMLButtonElement>('[data-testid="sb-gerade-toggle"]')!;
  const snapBtn = () => host.querySelector<HTMLButtonElement>('[data-testid="sb-snap-toggle"]')!;

  it("draws a snapped 2-point straight line when Shift is held during drag and avoids base redraws during preview", async () => {
    const onBasisRedraw = vi.fn();
    await act(async () => root.render(<SchreibLeinwand blattId="SW5_SHIFT" autosaveMs={0} onBasisRedraw={onBasisRedraw} />));
    const startBasis = onBasisRedraw.mock.calls.length;

    // Drag slightly off-horizontal while holding Shift (5° tilt snaps cleanly to 0°).
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 50, clientY: 100, shiftKey: true, pressure: 0.5 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 120, clientY: 106, shiftKey: true, pressure: 0.8 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 250, clientY: 112, shiftKey: true, pressure: 0.9 }));
    });
    expect(onBasisRedraw).toHaveBeenCalledTimes(startBasis);

    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 250, clientY: 112, shiftKey: true, pressure: 0 }));
    });
    expect(onBasisRedraw).toHaveBeenCalledTimes(startBasis + 1);

    const striche = ladeSchreibblatt("SW5_SHIFT").seiten[0].striche;
    expect(striche).toHaveLength(1);
    expect(striche[0].punkte).toHaveLength(2);
    // Horizontal snap keeps start.y and end.y identical!
    expect(striche[0].punkte[1].y).toBeCloseTo(striche[0].punkte[0].y, 1);
  });

  it("supports toggling Geraden-Modus and optional 15° snap for straight lines without holding Shift", async () => {
    await act(async () => root.render(<SchreibLeinwand blattId="SW5_LINEAL" autosaveMs={0} />));
    expect(geradeBtn().getAttribute("aria-pressed")).toBe("false");
    expect(snapBtn().getAttribute("aria-pressed")).toBe("true");

    // Enable Geraden-Modus and disable 15° snap -> exact unconstrained 2-point line.
    await act(async () => {
      geradeBtn().click();
      snapBtn().click();
    });
    expect(flaeche().dataset.gerade).toBe("true");
    expect(snapBtn().getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 40, clientY: 40, pressure: 0.5 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 120, clientY: 60, pressure: 0.5 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 200, clientY: 75, pressure: 0 }));
    });
    const strich = ladeSchreibblatt("SW5_LINEAL").seiten[0].striche[0];
    expect(strich.punkte).toHaveLength(2);
    // In logical A4 coords (794 / 400 = 1.985), start y !== end y because 15° snap is off.
    expect(Math.abs(strich.punkte[1].y - strich.punkte[0].y)).toBeGreaterThan(20);
  });

  it("switches tools via keyboard shortcuts (S/M/R/L) and ignores keys typed inside text fields", async () => {
    await act(async () => root.render(<SchreibLeinwand blattId="SW5_KEYS" autosaveMs={0} />));
    expect(leseStiftWerkzeug().werkzeug).toBe("stift");

    const press = async (target: Element, key: string) => {
      const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key });
      await act(async () => {
        target.dispatchEvent(ev);
      });
      return ev;
    };

    const mEv = await press(wurzel(), "m");
    expect(mEv.defaultPrevented).toBe(true);
    expect(leseStiftWerkzeug().werkzeug).toBe("marker");

    await press(wurzel(), "r");
    expect(leseStiftWerkzeug().werkzeug).toBe("radierer");

    await press(wurzel(), "s");
    expect(leseStiftWerkzeug().werkzeug).toBe("stift");

    await press(wurzel(), "l");
    expect(geradeBtn().getAttribute("aria-pressed")).toBe("true");
    await press(wurzel(), "l");
    expect(geradeBtn().getAttribute("aria-pressed")).toBe("false");

    // Text input inside writing sheet swallows tool shortcut keys cleanly.
    const feld = document.createElement("input");
    wurzel().appendChild(feld);
    const inputEv = await press(feld, "r");
    expect(inputEv.defaultPrevented).toBe(false);
    expect(leseStiftWerkzeug().werkzeug).toBe("stift");
    feld.remove();
  });
});
