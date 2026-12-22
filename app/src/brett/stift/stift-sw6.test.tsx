// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUSWAHL_PADDING,
  auswahlBounds,
  normalisiereBox,
  punktInBox,
  strichBounds,
  stricheInBox,
  verschiebeStriche,
} from "./auswahl";
import { leereHandballenFuerTest } from "./eingabe";
import { zeichneAuswahlEbene } from "./leinwand";
import { ladeSchreibblatt, speichereSchreibblatt, type SchreibStrich } from "./seiten";
import { istLoeschTaste, stiftWerkzeugKuerzel } from "./verlauf";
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

function makeStrich(id: string, punkte: [number, number][], basisBreite = 2): SchreibStrich {
  return {
    id,
    punkte: punkte.map(([x, y]) => ({ x, y, pressure: 0.5 })),
    zeigerArt: "pen",
    farbe: "ink",
    basisBreite,
  };
}

describe("SW6 unit: bounding boxes, marquee hit-testing, translation, and Delete/V shortcuts", () => {
  it("computes stroke and union bounding boxes including stroke half-width", () => {
    expect(strichBounds(makeStrich("empty", []))).toBeNull();

    const s1 = makeStrich("s1", [[20, 40], [100, 80]], 4);
    expect(strichBounds(s1)).toEqual({ minX: 18, minY: 38, maxX: 102, maxY: 82 });

    const s2 = makeStrich("s2", [[120, 10], [140, 60]], 2);
    expect(auswahlBounds([s1, s2], new Set())).toBeNull();
    expect(auswahlBounds([s1, s2], new Set(["missing"]))).toBeNull();
    expect(auswahlBounds([s1, s2], new Set(["s1", "s2"]))).toEqual({
      minX: 18,
      minY: 9,
      maxX: 141,
      maxY: 82,
    });

    expect(normalisiereBox([120, 90], [20, 30])).toEqual({
      minX: 20,
      minY: 30,
      maxX: 120,
      maxY: 90,
    });
    expect(punktInBox([20, 30], { minX: 20, minY: 30, maxX: 100, maxY: 80 })).toBe(true);
    expect(punktInBox([15, 30], { minX: 20, minY: 30, maxX: 100, maxY: 80 }, 5)).toBe(true);
    expect(punktInBox([14, 30], { minX: 20, minY: 30, maxX: 100, maxY: 80 }, 5)).toBe(false);
  });

  it("selects strokes by points, dots, and intersecting segments without diagonal false positives", () => {
    const inside = makeStrich("inside", [[50, 50], [70, 70]]);
    const dot = makeStrich("dot", [[90, 90]], 6);
    const crossing = makeStrich("crossing", [[10, 60], [200, 60]]);
    const diagonalMiss = makeStrich("diag-miss", [[0, 220], [220, 0]]);
    const outside = makeStrich("outside", [[300, 300], [350, 350]]);

    const box = normalisiereBox([40, 40], [100, 100]);
    const hits = stricheInBox([inside, dot, crossing, diagonalMiss, outside], box);
    expect([...hits].sort()).toEqual(["crossing", "dot", "inside"]);

    // Diagonal stroke far from a small top-left box whose bbox still overlaps it must NOT match.
    const topLeft = normalisiereBox([5, 5], [30, 30]);
    expect([...stricheInBox([diagonalMiss], topLeft)]).toEqual([]);

    // Single dot outside box only matches when its radius overlaps the box.
    const nearDot = normalisiereBox([92, 92], [110, 110]);
    expect([...stricheInBox([dot], nearDot)]).toEqual(["dot"]);
    const farDot = normalisiereBox([95, 95], [110, 110]);
    expect([...stricheInBox([dot], farDot)]).toEqual([]);
  });

  it("translates only selected strokes, preserves untouched references, and leaves originals immutable", () => {
    const s1 = makeStrich("s1", [[10, 20], [30, 40]], 2);
    const s2 = makeStrich("s2", [[100, 100], [120, 120]], 4);
    const input = [s1, s2];

    expect(verschiebeStriche(input, new Set(["s1"]), 0, 0)).toBe(input);
    expect(verschiebeStriche(input, new Set(), 10, 15)).toBe(input);

    const moved = verschiebeStriche(input, new Set(["s1"]), 15.24, -5.56);
    expect(moved[0].punkte).toEqual([
      { x: 25.2, y: 14.4, pressure: 0.5 },
      { x: 45.2, y: 34.4, pressure: 0.5 },
    ]);
    expect(moved[0].basisBreite).toBe(2);
    expect(moved[1]).toBe(s2);
    // Input array and original stroke remain untouched.
    expect(s1.punkte[0]).toEqual({ x: 10, y: 20, pressure: 0.5 });
  });

  it("draws selection frame, corner handles, translated preview strokes, and marquee on overlay canvas", () => {
    const ctx = makeCtx();
    const canvas = document.createElement("canvas");
    canvas.getContext = vi.fn(() => ctx as unknown as CanvasRenderingContext2D) as unknown as typeof canvas.getContext;
    const strich = makeStrich("s1", [[20, 20], [80, 60]], 2);

    zeichneAuswahlEbene(
      canvas,
      {
        auswahlBox: strichBounds(strich),
        vorschauStriche: [strich],
        dx: 30,
        dy: 15,
        rahmen: { minX: 10, minY: 10, maxX: 100, maxY: 100 },
        akzentFarbe: "#1d4ed8",
      },
      400,
      566,
      1,
      1,
    );

    expect(ctx.clearRect).toHaveBeenCalled();
    expect(ctx.translate).toHaveBeenCalledWith(30, 15);
    expect(ctx.strokeRect).toHaveBeenCalled();
    expect(ctx.setLineDash).toHaveBeenCalled();
    // Dashed box respects AUSWAHL_PADDING around selection bounds.
    const boxCall = ctx.strokeRect.mock.calls.find(
      ([x, y]) => x === 19 + 30 - AUSWAHL_PADDING && y === 19 + 15 - AUSWAHL_PADDING,
    );
    expect(boxCall).toBeDefined();
  });

  it("recognizes V for Auswahl and Delete/Backspace only outside text fields and without modifiers", () => {
    expect(stiftWerkzeugKuerzel({ ctrlKey: false, metaKey: false, altKey: false, key: "v" })).toBe("auswahl");
    expect(stiftWerkzeugKuerzel({ ctrlKey: false, metaKey: false, altKey: false, key: "V" })).toBe("auswahl");
    expect(stiftWerkzeugKuerzel({ ctrlKey: true, metaKey: false, altKey: false, key: "v" })).toBeNull();

    const del = (key: string, mehr: Record<string, unknown> = {}) =>
      istLoeschTaste({ ctrlKey: false, metaKey: false, altKey: false, key, ...mehr });
    expect(del("Delete")).toBe(true);
    expect(del("Backspace")).toBe(true);
    expect(del("Enter")).toBe(false);
    expect(del("Delete", { ctrlKey: true })).toBe(false);
    expect(del("Backspace", { altKey: true })).toBe(false);
    expect(del("Delete", { isComposing: true })).toBe(false);
    expect(del("Backspace", { defaultPrevented: true })).toBe(false);

    for (const tag of ["input", "textarea", "select"]) {
      const el = document.createElement(tag);
      expect(del("Delete", { target: el })).toBe(false);
      expect(del("Backspace", { target: el })).toBe(false);
    }
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(del("Delete", { target: editable })).toBe(false);
  });
});

describe("SW6 UI: select strokes by marquee, drag to move, Delete/Backspace, Undo/Redo, and autosave", () => {
  let host: HTMLDivElement;
  let root: Root;
  let liveCtx: ReturnType<typeof makeCtx>;
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origGetRect = HTMLElement.prototype.getBoundingClientRect;
  const origClientW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const origClientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");

  beforeEach(() => {
    localStorage.clear();
    leereHandballenFuerTest();
    leereStiftWerkzeugFuerTest();
    invokeMock.mockReset().mockResolvedValue(null);
    liveCtx = makeCtx();
    HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
      return (this.dataset?.layer === "live" ? liveCtx : makeCtx()) as unknown as CanvasRenderingContext2D;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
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
  const auswahlBtn = () => host.querySelector<HTMLButtonElement>('[data-testid="sb-auswahl-toggle"]')!;
  const loeschenBtn = () => host.querySelector<HTMLButtonElement>('[data-testid="sb-auswahl-loeschen"]');
  const undoBtn = () => host.querySelector<HTMLButtonElement>('button[aria-label="Rückgängig"]')!;
  const redoBtn = () => host.querySelector<HTMLButtonElement>('button[aria-label="Wiederherstellen"]')!;

  function seedBlatt(blattId: string, striche: SchreibStrich[]) {
    speichereSchreibblatt({
      fassung: 1,
      blattId,
      raster: "blanko",
      aktiveSeite: 0,
      seiten: [{ id: "s-1", striche }],
      aktualisiertMs: Date.now(),
    });
  }

  // Note: canvas client size is 400×566 while logical A4 page size is 794×1123 (~1.985x scale).
  const toClient = (x: number, y: number) => ({
    clientX: (x / 794) * 400,
    clientY: (y / 1123) * 566,
  });

  it("selects strokes by marquee, moves them as one undo/redo step, and triggers autosave", async () => {
    const s1 = makeStrich("s1", [[100, 100], [160, 140]]);
    const s2 = makeStrich("s2", [[400, 500], [460, 540]]);
    seedBlatt("SW6_MOVE", [s1, s2]);

    await act(async () => root.render(<SchreibLeinwand blattId="SW6_MOVE" autosaveMs={0} />));

    // Switch to Auswahl via shortcut V.
    await act(async () => {
      wurzel().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "v" }));
    });
    expect(leseStiftWerkzeug().werkzeug).toBe("auswahl");
    expect(auswahlBtn().getAttribute("aria-pressed")).toBe("true");

    // Drag a marquee covering only s1 (not s2).
    liveCtx.strokeRect.mockClear();
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(60, 60)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(200, 180)));
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(200, 180)));
    });
    expect(loeschenBtn()?.textContent).toContain("1");
    expect(liveCtx.strokeRect).toHaveBeenCalled();
    // Selecting alone must NOT push an undo entry.
    expect(undoBtn().disabled).toBe(true);

    // Drag inside the selection box to move s1 by (+100, +50) in logical coordinates.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(130, 120)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(180, 145)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(230, 170)));
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(230, 170)));
    });

    const nachMove = ladeSchreibblatt("SW6_MOVE").seiten[0].striche;
    expect(nachMove[0].punkte[0].x).toBeCloseTo(200, 0);
    expect(nachMove[0].punkte[0].y).toBeCloseTo(150, 0);
    // Untouched s2 stays put.
    expect(nachMove[1].punkte[0]).toEqual({ x: 400, y: 500, pressure: 0.5 });

    // Exactly ONE undo step restores the original position, and redo re-applies the move.
    await act(async () => undoBtn().click());
    expect(undoBtn().disabled).toBe(true);
    expect(redoBtn().disabled).toBe(false);
    expect(ladeSchreibblatt("SW6_MOVE").seiten[0].striche[0].punkte[0].x).toBeCloseTo(100, 0);

    await act(async () => redoBtn().click());
    expect(ladeSchreibblatt("SW6_MOVE").seiten[0].striche[0].punkte[0].x).toBeCloseTo(200, 0);
  });

  it("deletes selected strokes on Delete/Backspace (never from a text field) with clean Undo/Redo", async () => {
    const s1 = makeStrich("s1", [[100, 100], [160, 140]]);
    const s2 = makeStrich("s2", [[120, 200], [180, 220]]);
    seedBlatt("SW6_DEL", [s1, s2]);

    await act(async () => root.render(<SchreibLeinwand blattId="SW6_DEL" autosaveMs={0} />));
    await act(async () => auswahlBtn().click());

    // Select both strokes.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(80, 80)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(220, 250)));
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(220, 250)));
    });
    expect(loeschenBtn()?.textContent).toContain("2");

    // Backspace inside an <input> must NOT delete strokes.
    const feld = document.createElement("input");
    wurzel().appendChild(feld);
    const inputDel = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Backspace" });
    await act(async () => {
      feld.dispatchEvent(inputDel);
    });
    expect(inputDel.defaultPrevented).toBe(false);
    expect(ladeSchreibblatt("SW6_DEL").seiten[0].striche).toHaveLength(2);
    feld.remove();

    // Delete on the writing sheet removes both selected strokes in ONE undo step.
    const delEv = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Delete" });
    await act(async () => {
      wurzel().dispatchEvent(delEv);
    });
    expect(delEv.defaultPrevented).toBe(true);
    expect(ladeSchreibblatt("SW6_DEL").seiten[0].striche).toHaveLength(0);
    expect(loeschenBtn()).toBeNull();

    // Single Undo brings BOTH strokes back and persists.
    await act(async () => undoBtn().click());
    expect(undoBtn().disabled).toBe(true);
    expect(ladeSchreibblatt("SW6_DEL").seiten[0].striche).toHaveLength(2);

    // Select again and test Backspace directly.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(80, 80)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(220, 170)));
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(220, 170)));
    });
    await act(async () => {
      wurzel().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Backspace" }));
    });
    expect(ladeSchreibblatt("SW6_DEL").seiten[0].striche).toHaveLength(1);
    expect(ladeSchreibblatt("SW6_DEL").seiten[0].striche[0].id).toBe("s2");
  });

  it("clears selection on Escape and when switching away to another tool", async () => {
    seedBlatt("SW6_ESC", [makeStrich("s1", [[100, 100], [160, 140]])]);
    await act(async () => root.render(<SchreibLeinwand blattId="SW6_ESC" autosaveMs={0} />));
    await act(async () => auswahlBtn().click());

    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(80, 80)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(200, 160)));
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(200, 160)));
    });
    expect(loeschenBtn()).not.toBeNull();

    const esc = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" });
    await act(async () => {
      wurzel().dispatchEvent(esc);
    });
    expect(esc.defaultPrevented).toBe(true);
    expect(loeschenBtn()).toBeNull();

    // Select again, then switch to Stift via S -> selection clears.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(80, 80)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(200, 160)));
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(200, 160)));
    });
    expect(loeschenBtn()).not.toBeNull();
    await act(async () => {
      wurzel().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "s" }));
    });
    expect(loeschenBtn()).toBeNull();
  });

  it("ignores a second touch pointer during selection drag and allows a pen to take over cleanly", async () => {
    const s1 = makeStrich("s1", [[100, 100], [160, 140]]);
    const s2 = makeStrich("s2", [[400, 500], [460, 540]]);
    seedBlatt("SW6_MULTI", [s1, s2]);

    await act(async () => root.render(<SchreibLeinwand blattId="SW6_MULTI" autosaveMs={0} />));
    await act(async () => auswahlBtn().click());

    // Select s1 via touch (no pen detected yet).
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { ...toClient(60, 60), pointerId: 1, pointerType: "touch" }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { ...toClient(200, 180), pointerId: 1, pointerType: "touch" }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { ...toClient(200, 180), pointerId: 1, pointerType: "touch" }));
    });
    expect(loeschenBtn()?.textContent).toContain("1");

    // Finger 1 starts moving s1; finger 2 taps elsewhere and must NOT hijack or drop the drag.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { ...toClient(130, 120), pointerId: 1, pointerType: "touch" }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { ...toClient(180, 145), pointerId: 1, pointerType: "touch" }));
      liveCanvas().dispatchEvent(makePointer("pointerdown", { ...toClient(500, 700), pointerId: 2, pointerType: "touch" }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { ...toClient(500, 700), pointerId: 2, pointerType: "touch" }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { ...toClient(230, 170), pointerId: 1, pointerType: "touch" }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { ...toClient(230, 170), pointerId: 1, pointerType: "touch" }));
    });

    const nachMove = ladeSchreibblatt("SW6_MULTI").seiten[0].striche;
    expect(nachMove[0].punkte[0].x).toBeCloseTo(200, 0);
    expect(nachMove[0].punkte[0].y).toBeCloseTo(150, 0);

    // Finger 1 starts another touch move; pen takes over (touch pointerup will be ignored by palm rejection).
    const basisCtxs: ReturnType<typeof makeCtx>[] = [];
    const origGet = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
      if (this.dataset?.layer === "basis") {
        const c = makeCtx();
        basisCtxs.push(c);
        return c as unknown as CanvasRenderingContext2D;
      }
      return liveCtx as unknown as CanvasRenderingContext2D;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    try {
      await act(async () => {
        liveCanvas().dispatchEvent(makePointer("pointerdown", { ...toClient(230, 170), pointerId: 10, pointerType: "touch" }));
        liveCanvas().dispatchEvent(makePointer("pointermove", { ...toClient(280, 200), pointerId: 10, pointerType: "touch" }));
      });
      // Commit auswahlZieht = true before pen arrives and takes over.
      await act(async () => {
        // Pen selects s2 instead.
        liveCanvas().dispatchEvent(makePointer("pointerdown", { ...toClient(360, 460), pointerId: 20, pointerType: "pen" }));
        liveCanvas().dispatchEvent(makePointer("pointermove", { ...toClient(500, 580), pointerId: 20, pointerType: "pen" }));
        liveCanvas().dispatchEvent(makePointer("pointerup", { ...toClient(500, 580), pointerId: 20, pointerType: "pen" }));
        // Orphaned touch pointerup is ignored by palm rejection.
        liveCanvas().dispatchEvent(makePointer("pointerup", { ...toClient(280, 200), pointerId: 10, pointerType: "touch" }));
      });
      // Both strokes (s1 and s2) must remain visible on the base canvas after pen takeover.
      const letzterBasis = basisCtxs.at(-1)!;
      expect(letzterBasis.stroke.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(loeschenBtn()?.textContent).toContain("1");
    } finally {
      HTMLCanvasElement.prototype.getContext = origGet;
    }
  });

  it("clears overlay ghosts on pointercancel (move and initial marquee) and on tool switch mid-marquee", async () => {
    seedBlatt("SW6_CANCEL", [makeStrich("s1", [[100, 100], [160, 140]])]);
    await act(async () => root.render(<SchreibLeinwand blattId="SW6_CANCEL" autosaveMs={0} />));
    await act(async () => auswahlBtn().click());

    // Scenario b1: first marquee (empty selection) cancelled by pointercancel.
    liveCtx.clearRect.mockClear();
    liveCtx.strokeRect.mockClear();
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(500, 500)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(620, 620)));
      liveCtx.clearRect.mockClear();
      liveCtx.strokeRect.mockClear();
      liveCanvas().dispatchEvent(makePointer("pointercancel", toClient(620, 620)));
    });
    expect(liveCtx.clearRect).toHaveBeenCalled();
    expect(liveCtx.strokeRect).not.toHaveBeenCalled();

    // Scenario b2: first marquee (empty selection) interrupted by switching to Stift via S.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(500, 500)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(620, 620)));
      liveCtx.clearRect.mockClear();
      liveCtx.strokeRect.mockClear();
      wurzel().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "s" }));
    });
    expect(liveCtx.clearRect).toHaveBeenCalled();
    expect(liveCtx.strokeRect).not.toHaveBeenCalled();

    // Scenario a: select s1, start moving, then pointercancel -> no translated preview left, s1 unchanged.
    await act(async () => auswahlBtn().click());
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(80, 80)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(200, 180)));
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(200, 180)));
    });
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(130, 120)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(210, 180)));
      liveCtx.clearRect.mockClear();
      liveCtx.translate.mockClear();
      liveCtx.strokeRect.mockClear();
      liveCanvas().dispatchEvent(makePointer("pointercancel", toClient(210, 180)));
    });
    expect(liveCtx.clearRect).toHaveBeenCalled();
    expect(liveCtx.translate).not.toHaveBeenCalled();
    expect(liveCtx.strokeRect).toHaveBeenCalled();
    expect(ladeSchreibblatt("SW6_CANCEL").seiten[0].striche[0].punkte[0].x).toBeCloseTo(100, 0);
  });

  it("returns focus to the writing sheet after clicking Löschen so Ctrl+Z restores the strokes", async () => {
    seedBlatt("SW6_FOCUS", [makeStrich("s1", [[100, 100], [160, 140]])]);
    await act(async () => root.render(<SchreibLeinwand blattId="SW6_FOCUS" autosaveMs={0} />));
    await act(async () => auswahlBtn().click());

    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(80, 80)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(200, 180)));
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(200, 180)));
    });

    const btn = loeschenBtn()!;
    expect(btn).not.toBeNull();
    await act(async () => {
      btn.focus();
      btn.click();
    });
    expect(ladeSchreibblatt("SW6_FOCUS").seiten[0].striche).toHaveLength(0);
    expect(document.activeElement).toBe(wurzel());

    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "z", ctrlKey: true }),
      );
    });
    expect(ladeSchreibblatt("SW6_FOCUS").seiten[0].striche).toHaveLength(1);
  });

  it("ignores undo and redo while dragging a selection so no history step is lost", async () => {
    seedBlatt("SW6_UNDO_DRAG", [makeStrich("s1", [[100, 100], [160, 140]])]);
    await act(async () => root.render(<SchreibLeinwand blattId="SW6_UNDO_DRAG" autosaveMs={0} />));
    await act(async () => auswahlBtn().click());

    // Select s1 and move it from x=100 to x=150.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(80, 80)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(200, 180)));
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(200, 180)));
    });
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(130, 120)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(180, 120)));
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(180, 120)));
    });
    expect(ladeSchreibblatt("SW6_UNDO_DRAG").seiten[0].striche[0].punkte[0].x).toBeCloseTo(150, 0);

    // Drag again toward x=200 and press Ctrl+Z mid-drag -> must be ignored.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", toClient(180, 120)));
      liveCanvas().dispatchEvent(makePointer("pointermove", toClient(230, 120)));
      wurzel().dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "z", ctrlKey: true }),
      );
      undoBtn().click();
      liveCanvas().dispatchEvent(makePointer("pointerup", toClient(230, 120)));
    });
    expect(ladeSchreibblatt("SW6_UNDO_DRAG").seiten[0].striche[0].punkte[0].x).toBeCloseTo(200, 0);

    // Both prior positions (150 and 100) remain reachable via Undo.
    await act(async () => undoBtn().click());
    expect(ladeSchreibblatt("SW6_UNDO_DRAG").seiten[0].striche[0].punkte[0].x).toBeCloseTo(150, 0);
    await act(async () => undoBtn().click());
    expect(ladeSchreibblatt("SW6_UNDO_DRAG").seiten[0].striche[0].punkte[0].x).toBeCloseTo(100, 0);
  });
});
