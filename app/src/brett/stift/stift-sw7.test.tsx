// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stricheInBox, normalisiereBox } from "./auswahl";
import { leereHandballenFuerTest } from "./eingabe";
import {
  FORM_ELLIPSE_SEGMENTE,
  FORM_WERKZEUGE,
  erstelleFormPunkte,
  istFormWerkzeug,
  normiereFormEndpunkt,
} from "./formen";
import { exportiereSeiteAlsCanvas, zeichneStrichAufCanvas } from "./leinwand";
import { ladeSchreibblatt, speichereSchreibblatt, type SchreibStrich } from "./seiten";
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
    setLineDash: vi.fn(),
    translate: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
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

describe("SW7 unit: physics shape geometry, Shift snap, and sharp polyline rendering", () => {
  it("exposes arrow, rectangle, and circle/ellipse shape tools", () => {
    expect(FORM_WERKZEUGE.map((f) => f.id)).toEqual(["pfeil", "rechteck", "ellipse"]);
    expect(istFormWerkzeug("pfeil")).toBe(true);
    expect(istFormWerkzeug("rechteck")).toBe(true);
    expect(istFormWerkzeug("ellipse")).toBe(true);
    expect(istFormWerkzeug("stift")).toBe(false);
    expect(istFormWerkzeug(null)).toBe(false);
  });

  it("builds a symmetric arrow with crisp wings and snaps angle to 15° steps with Shift", () => {
    const start = { x: 100, y: 100 };
    const end = { x: 200, y: 100 };
    const pts = erstelleFormPunkte("pfeil", start, end, { basisBreite: 2 });
    expect(pts).toHaveLength(5);
    expect(pts[0]).toEqual({ x: 100, y: 100, pressure: 0.5 });
    expect(pts[1]).toEqual({ x: 200, y: 100, pressure: 0.5 });
    expect(pts[3]).toEqual({ x: 200, y: 100, pressure: 0.5 });
    // Symmetric wings behind the tip.
    expect(pts[2].x).toBeLessThan(200);
    expect(pts[4].x).toBeLessThan(200);
    expect(pts[2].x).toBeCloseTo(pts[4].x, 1);
    expect(Math.abs(pts[2].y - 100)).toBeCloseTo(Math.abs(pts[4].y - 100), 1);
    expect(pts[2].y).toBeLessThan(100);
    expect(pts[4].y).toBeGreaterThan(100);

    // Near 6° snaps to 0° when Shift is held.
    const rad6 = (6 * Math.PI) / 180;
    const snapped = normiereFormEndpunkt(
      start,
      { x: 100 + Math.cos(rad6) * 80, y: 100 + Math.sin(rad6) * 80 },
      "pfeil",
      true,
    );
    expect(snapped).toEqual({ x: 180, y: 100, pressure: 0.5 });

    // Near 29° snaps to 30° when Shift is held.
    const rad29 = (29 * Math.PI) / 180;
    const snapped30 = normiereFormEndpunkt(
      start,
      { x: 100 + Math.cos(rad29) * 100, y: 100 + Math.sin(rad29) * 100 },
      "pfeil",
      true,
    );
    expect(snapped30.x).toBeCloseTo(186.6, 1);
    expect(snapped30.y).toBeCloseTo(150, 1);

    // Degenerate click returns a single point.
    expect(erstelleFormPunkte("pfeil", start, { x: 100.2, y: 100.2 })).toEqual([{ x: 100, y: 100, pressure: 0.5 }]);
  });

  it("disables Shift angle snap when snapGrad is 0", () => {
    const start = { x: 100, y: 100 };
    const rad6 = (6 * Math.PI) / 180;
    const end = { x: 100 + Math.cos(rad6) * 80, y: 100 + Math.sin(rad6) * 80 };
    const free = normiereFormEndpunkt(start, end, "pfeil", true, 0);
    expect(free.y).toBeGreaterThan(105);
  });

  it("builds a closed 4-corner rectangle regardless of drag direction and constrains to square with Shift", () => {
    // Drag from bottom-right to top-left.
    const pts = erstelleFormPunkte("rechteck", { x: 220, y: 180 }, { x: 100, y: 120 });
    expect(pts).toEqual([
      { x: 100, y: 120, pressure: 0.5 },
      { x: 220, y: 120, pressure: 0.5 },
      { x: 220, y: 180, pressure: 0.5 },
      { x: 100, y: 180, pressure: 0.5 },
      { x: 100, y: 120, pressure: 0.5 },
    ]);

    // Shift forces square using the larger delta while preserving quadrant signs.
    const sq = erstelleFormPunkte("rechteck", { x: 100, y: 100 }, { x: 180, y: 130 }, { shift: true });
    expect(sq).toEqual([
      { x: 100, y: 100, pressure: 0.5 },
      { x: 180, y: 100, pressure: 0.5 },
      { x: 180, y: 180, pressure: 0.5 },
      { x: 100, y: 180, pressure: 0.5 },
      { x: 100, y: 100, pressure: 0.5 },
    ]);

    // Degenerate click returns a single point.
    expect(erstelleFormPunkte("rechteck", { x: 50, y: 50 }, { x: 50.1, y: 50.2 })).toEqual([
      { x: 50, y: 50, pressure: 0.5 },
    ]);
  });

  it("builds a closed ellipse and constrains to a circle with Shift", () => {
    const ellipse = erstelleFormPunkte("ellipse", { x: 100, y: 100 }, { x: 220, y: 160 });
    expect(ellipse).toHaveLength(FORM_ELLIPSE_SEGMENTE + 1);
    expect(ellipse[0]).toEqual(ellipse[ellipse.length - 1]);
    const xs = ellipse.map((p) => p.x);
    const ys = ellipse.map((p) => p.y);
    expect(Math.min(...xs)).toBeCloseTo(100, 1);
    expect(Math.max(...xs)).toBeCloseTo(220, 1);
    expect(Math.min(...ys)).toBeCloseTo(100, 1);
    expect(Math.max(...ys)).toBeCloseTo(160, 1);

    const circle = erstelleFormPunkte("ellipse", { x: 100, y: 100 }, { x: 180, y: 130 }, { shift: true });
    const cxs = circle.map((p) => p.x);
    const cys = circle.map((p) => p.y);
    expect(Math.max(...cxs) - Math.min(...cxs)).toBeCloseTo(80, 1);
    expect(Math.max(...cys) - Math.min(...cys)).toBeCloseTo(80, 1);
  });

  it("renders eckig strokes with straight lineTo segments instead of quadratic smoothing", () => {
    const ctx = makeCtx();
    const rect: SchreibStrich = {
      id: "r1",
      punkte: erstelleFormPunkte("rechteck", { x: 10, y: 20 }, { x: 110, y: 70 }),
      eckig: true,
      zeigerArt: "pen",
      farbe: "ink",
      basisBreite: 2,
    };
    zeichneStrichAufCanvas(ctx as unknown as CanvasRenderingContext2D, rect);
    expect(ctx.moveTo).toHaveBeenCalledWith(10, 20);
    expect(ctx.lineTo).toHaveBeenCalledTimes(4);
    expect(ctx.quadraticCurveTo).not.toHaveBeenCalled();
    expect(ctx.stroke).toHaveBeenCalledTimes(1);
  });

  it("persists eckig through autosave/load and keeps shapes compatible with marquee selection", () => {
    const blattId = "sw7-persist-test";
    const arrow: SchreibStrich = {
      id: "arr-1",
      punkte: erstelleFormPunkte("pfeil", { x: 50, y: 50 }, { x: 150, y: 50 }),
      eckig: true,
      zeigerArt: "pen",
      farbe: "blau",
      basisBreite: 2,
    };
    const daten = ladeSchreibblatt(blattId);
    daten.seiten[0].striche = [arrow];
    expect(speichereSchreibblatt(daten)).toBe(true);

    const reloaded = ladeSchreibblatt(blattId);
    expect(reloaded.seiten[0].striche[0].eckig).toBe(true);
    expect(reloaded.seiten[0].striche[0].punkte).toHaveLength(5);

    const hits = stricheInBox(reloaded.seiten[0].striche, normalisiereBox([120, 30], [160, 70]));
    expect([...hits]).toEqual(["arr-1"]);
  });
});

describe("SW7 integration: SchreibLeinwand shape tools, live preview, Shift snap, Undo/Redo, Selection & Export", () => {
  let host: HTMLDivElement;
  let root: Root;
  let basisCtx: ReturnType<typeof makeCtx>;
  let liveCtx: ReturnType<typeof makeCtx>;
  let exportCtx: ReturnType<typeof makeCtx>;
  let origGetContext: typeof HTMLCanvasElement.prototype.getContext;
  let origToDataURL: typeof HTMLCanvasElement.prototype.toDataURL;
  let origRect: typeof Element.prototype.getBoundingClientRect;

  beforeEach(() => {
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
    basisCtx = makeCtx();
    liveCtx = makeCtx();
    exportCtx = makeCtx();
    origGetContext = HTMLCanvasElement.prototype.getContext;
    origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    origRect = Element.prototype.getBoundingClientRect;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
      const layer = this.getAttribute("data-layer");
      if (layer === "basis") return basisCtx as unknown as RenderingContext;
      if (layer === "live") return liveCtx as unknown as RenderingContext;
      return exportCtx as unknown as RenderingContext;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(() => "data:image/png;base64,SW7TEST");
    Element.prototype.getBoundingClientRect = function () {
      return { x: 0, y: 0, left: 0, top: 0, right: 794, bottom: 1123, width: 794, height: 1123, toJSON: () => ({}) };
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    HTMLCanvasElement.prototype.getContext = origGetContext;
    HTMLCanvasElement.prototype.toDataURL = origToDataURL;
    Element.prototype.getBoundingClientRect = origRect;
    localStorage.clear();
  });

  async function renderBlatt(blattId: string, props: Partial<Parameters<typeof SchreibLeinwand>[0]> = {}) {
    await act(async () => {
      root.render(<SchreibLeinwand blattId={blattId} autosaveMs={5000} {...props} />);
    });
    return {
      wurzel: host.querySelector(".sb-wurzel") as HTMLDivElement,
      live: host.querySelector('[data-layer="live"]') as HTMLCanvasElement,
      flaeche: host.querySelector(".sb-flaeche") as HTMLDivElement,
    };
  }

  async function drawShape(
    live: HTMLCanvasElement,
    from: [number, number],
    to: [number, number],
    shiftKey = false,
  ) {
    await act(async () => {
      live.dispatchEvent(makePointer("pointerdown", { clientX: from[0], clientY: from[1], shiftKey }));
      live.dispatchEvent(makePointer("pointermove", { clientX: to[0], clientY: to[1], shiftKey }));
    });
    await act(async () => {
      live.dispatchEvent(makePointer("pointerup", { clientX: to[0], clientY: to[1], shiftKey }));
    });
  }

  it("draws arrow, rectangle, and circle via live overlay without base redraws mid-drag, supporting Undo/Redo", async () => {
    let basisRedraws = 0;
    let liveRedraws = 0;
    const blattId = "sw7-draw-all";
    const { live, wurzel } = await renderBlatt(blattId, {
      onBasisRedraw: () => {
        basisRedraws += 1;
      },
      onLiveRedraw: () => {
        liveRedraws += 1;
      },
    });

    // Draw arrow with Shift snap (near 6° -> 0°).
    await act(async () => {
      (host.querySelector('[data-testid="sb-form-pfeil"]') as HTMLButtonElement).click();
    });
    expect(leseStiftWerkzeug().werkzeug).toBe("pfeil");

    const rad6 = (6 * Math.PI) / 180;
    const beforeBasis = basisRedraws;
    const beforeLive = liveRedraws;
    await act(async () => {
      live.dispatchEvent(makePointer("pointerdown", { clientX: 100, clientY: 100, shiftKey: true }));
      live.dispatchEvent(
        makePointer("pointermove", {
          clientX: 100 + Math.cos(rad6) * 100,
          clientY: 100 + Math.sin(rad6) * 100,
          shiftKey: true,
        }),
      );
    });
    expect(basisRedraws).toBe(beforeBasis);
    expect(liveRedraws).toBeGreaterThan(beforeLive);
    await act(async () => {
      live.dispatchEvent(
        makePointer("pointerup", {
          clientX: 100 + Math.cos(rad6) * 100,
          clientY: 100 + Math.sin(rad6) * 100,
          shiftKey: true,
        }),
      );
    });

    // Draw rectangle (Shift -> square).
    await act(async () => {
      (host.querySelector('[data-testid="sb-form-rechteck"]') as HTMLButtonElement).click();
    });
    await drawShape(live, [200, 200], [280, 240], true);

    // Draw ellipse.
    await act(async () => {
      (host.querySelector('[data-testid="sb-form-ellipse"]') as HTMLButtonElement).click();
    });
    await drawShape(live, [300, 300], [420, 360], false);

    // Flush via unmount and inspect persisted strokes.
    await act(async () => root.unmount());
    root = createRoot(host);
    const saved = ladeSchreibblatt(blattId);
    expect(saved.seiten[0].striche).toHaveLength(3);
    const [arr, rect, ell] = saved.seiten[0].striche;
    expect(arr.eckig).toBe(true);
    expect(arr.punkte).toHaveLength(5);
    expect(arr.punkte[1].x).toBeCloseTo(200, 0);
    expect(arr.punkte[1].y).toBe(100);
    expect(arr.punkte[1].pressure).toBe(0.5);

    expect(rect.eckig).toBe(true);
    expect(rect.punkte).toEqual([
      { x: 200, y: 200, pressure: 0.5 },
      { x: 280, y: 200, pressure: 0.5 },
      { x: 280, y: 280, pressure: 0.5 },
      { x: 200, y: 280, pressure: 0.5 },
      { x: 200, y: 200, pressure: 0.5 },
    ]);

    expect(ell.eckig).toBe(true);
    expect(ell.punkte).toHaveLength(FORM_ELLIPSE_SEGMENTE + 1);

    // Re-render and verify HiDPI export draws all 3 sharp shapes with lineTo (no quadraticCurveTo).
    exportCtx.quadraticCurveTo.mockClear();
    exportCtx.lineTo.mockClear();
    exportiereSeiteAlsCanvas(saved.seiten[0], saved.raster, { skala: 2 });
    expect(exportCtx.quadraticCurveTo).not.toHaveBeenCalled();
    expect(exportCtx.lineTo.mock.calls.length).toBeGreaterThanOrEqual(4 + 4 + FORM_ELLIPSE_SEGMENTE);

    // Verify Undo/Redo on a fresh shape stroke.
    const r2 = await renderBlatt("sw7-undo");
    await act(async () => {
      (host.querySelector('[data-testid="sb-form-rechteck"]') as HTMLButtonElement).click();
    });
    await drawShape(r2.live, [50, 50], [150, 120]);
    const undoBtn = host.querySelector('button[aria-label="Rückgängig"]') as HTMLButtonElement;
    const redoBtn = host.querySelector('button[aria-label="Wiederherstellen"]') as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(false);
    await act(async () => undoBtn.click());
    expect(undoBtn.disabled).toBe(true);
    expect(redoBtn.disabled).toBe(false);
    await act(async () => redoBtn.click());
    expect(undoBtn.disabled).toBe(false);
    expect(redoBtn.disabled).toBe(true);
    // Keep wurzel referenced cleanly.
    expect(wurzel).toBeTruthy();
  });

  it("ignores accidental tiny clicks without committing empty shape dots", async () => {
    const blattId = "sw7-no-dot";
    const { live } = await renderBlatt(blattId);
    await act(async () => {
      (host.querySelector('[data-testid="sb-form-pfeil"]') as HTMLButtonElement).click();
    });
    await drawShape(live, [100, 100], [100.2, 100.2]);
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(ladeSchreibblatt(blattId).seiten[0].striche).toHaveLength(0);
  });

  it("selects, moves, and deletes drawn shapes with the SW6 Auswahl tool", async () => {
    const blattId = "sw7-select-shape";
    const { live, wurzel } = await renderBlatt(blattId);

    // Draw a rectangle from (100, 100) to (200, 160).
    await act(async () => {
      (host.querySelector('[data-testid="sb-form-rechteck"]') as HTMLButtonElement).click();
    });
    await drawShape(live, [100, 100], [200, 160]);

    // Switch to Auswahl and marquee across the top edge.
    await act(async () => {
      (host.querySelector('[data-testid="sb-auswahl-toggle"]') as HTMLButtonElement).click();
    });
    await drawShape(live, [120, 80], [180, 120]);
    expect(host.querySelector('[data-testid="sb-auswahl-loeschen"]')).not.toBeNull();

    // Drag selection by (+50, +30).
    await drawShape(live, [150, 130], [200, 160]);
    await act(async () => {
      wurzel.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[data-testid="sb-auswahl-loeschen"]')).toBeNull();

    // Undo Delete restores the moved rectangle.
    await act(async () => {
      (host.querySelector('button[aria-label="Rückgängig"]') as HTMLButtonElement).click();
    });
    await act(async () => root.unmount());
    root = createRoot(host);
    const saved = ladeSchreibblatt(blattId);
    expect(saved.seiten[0].striche).toHaveLength(1);
    expect(saved.seiten[0].striche[0].eckig).toBe(true);
    expect(saved.seiten[0].striche[0].punkte[0]).toEqual({ x: 150, y: 130, pressure: 0.5 });
    expect(saved.seiten[0].striche[0].punkte[2]).toEqual({ x: 250, y: 190, pressure: 0.5 });
  });

  it("supports erasing shapes with stroke and point erasers while preserving eckig on fragments", async () => {
    const blattId = "sw7-erase-shape";
    const { live } = await renderBlatt(blattId);

    // Draw a rectangle and erase across its top edge with point eraser.
    await act(async () => {
      (host.querySelector('[data-testid="sb-form-rechteck"]') as HTMLButtonElement).click();
    });
    await drawShape(live, [100, 100], [220, 180]);
    await act(async () => {
      (host.querySelector('[data-radier-modus="punkt"]') as HTMLButtonElement).click();
      (host.querySelector('button[aria-keyshortcuts="R"]') as HTMLButtonElement).click();
    });
    await drawShape(live, [160, 80], [160, 120]);
    await act(async () => root.unmount());
    root = createRoot(host);
    const afterPointErase = ladeSchreibblatt(blattId);
    expect(afterPointErase.seiten[0].striche).toHaveLength(2);
    expect(afterPointErase.seiten[0].striche.every((s) => s.eckig === true)).toBe(true);

    // Erase both remaining fragments completely with stroke eraser.
    const r2 = await renderBlatt(blattId);
    await act(async () => {
      (host.querySelector('[data-radier-modus="strich"]') as HTMLButtonElement).click();
      (host.querySelector('button[aria-keyshortcuts="R"]') as HTMLButtonElement).click();
    });
    await drawShape(r2.live, [100, 100], [100, 180]);
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(ladeSchreibblatt(blattId).seiten[0].striche).toHaveLength(0);
  });
});
