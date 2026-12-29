// @vitest-environment happy-dom
import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leereHandballenFuerTest } from "./eingabe";
import { berechneCanvasDpr } from "./raster";
import {
  flusheSchreibblaetterFuerBlatt,
  ladeSchreibblatt,
  ladeSchreibblattAusVault,
  leereSchreibblattCacheFuerTest,
  setzeSchreibblattVaultScope,
  speicherCacheGroesseFuerTest,
  speichereSchreibblatt,
  speichereSchreibblattImVault,
  erstelleSchreibblatt,
  fuegeSeiteHinzu,
  fuegeStrichHinzu,
} from "./seiten";
import { LIVEBLICK_PAUSE_MS, SchreibLeinwand } from "./SchreibLeinwand";
import { LoesungsblattKachel, type Loesungsblatt } from "../kacheln/Loesungsblatt";
import type { LiveStand, Quelle, QuelleInfo } from "../../liveblick/api";
import { LiveBlickAnschluss, type LiveBlickApi } from "../../liveblick/LiveBlickAnschluss";
import {
  mitUebungLiveBlick,
  uebungLiveBlick,
  type UebungLiveBlickKontext,
} from "../../liveblick/uebungBruecke";

const invokeMock = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
  convertFileSrc: (p: string) => `asset://${p}`,
  isTauri: () => false,
}));

function setzeTauriModus(an: boolean): void {
  const g = globalThis as { isTauri?: boolean };
  if (an) g.isTauri = true;
  else delete g.isTauri;
}
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("../kacheln/loesungsblatt-pdf", async (orig) => ({
  ...(await orig<object>()),
  seitenAlsJpeg: vi.fn(async () => ["LOESUNG_SEITE_1"]),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeCtx() {
  return {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt" as CanvasLineCap,
    lineJoin: "miter" as CanvasLineJoin,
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

describe("SchreibLeinwand: 2-Layer-Canvas, Raster, Mehrseiten, Autosave-Flush & Export", () => {
  let host: HTMLDivElement;
  let root: Root;
  let rectZoom = 1;
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
  const origGetRect = HTMLElement.prototype.getBoundingClientRect;
  const origClientW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const origClientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  const origDpr = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");

  beforeEach(() => {
    rectZoom = 1;
    setzeTauriModus(false);
    setzeSchreibblattVaultScope(null);
    leereSchreibblattCacheFuerTest();
    localStorage.clear();
    leereHandballenFuerTest();
    uebungLiveBlick.leere();
    invokeMock.mockReset().mockResolvedValue(null);
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    HTMLCanvasElement.prototype.getContext = vi.fn(() => makeCtx() as unknown as CanvasRenderingContext2D) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = vi.fn((mime?: string) => `data:${mime ?? "image/png"};base64,EXPORT_PAGE`);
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
        const w = 400 * rectZoom;
        const h = 566 * rectZoom;
        return { top: 0, left: 0, bottom: h, right: w, width: w, height: h, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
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
    HTMLCanvasElement.prototype.toDataURL = origToDataURL;
    HTMLElement.prototype.getBoundingClientRect = origGetRect;
    if (origClientW) Object.defineProperty(HTMLElement.prototype, "clientWidth", origClientW);
    else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    if (origClientH) Object.defineProperty(HTMLElement.prototype, "clientHeight", origClientH);
    else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    if (origDpr) Object.defineProperty(window, "devicePixelRatio", origDpr);
    else Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.grundHell;
    delete document.documentElement.dataset.grundDunkel;
    localStorage.clear();
    setzeTauriModus(false);
    setzeSchreibblattVaultScope(null);
    leereSchreibblattCacheFuerTest();
    leereHandballenFuerTest();
  });

  const liveCanvas = () => host.querySelector<HTMLCanvasElement>('canvas[data-layer="live"]')!;
  const basisCanvas = () => host.querySelector<HTMLCanvasElement>('canvas[data-layer="basis"]')!;

  it("separates static base canvas from live overlay canvas: zero base redraws during pointermove, redraws on commit/undo/redo/erase/grid/page/zoom", async () => {
    const onBasisRedraw = vi.fn();
    const onLiveRedraw = vi.fn();

    await act(async () =>
      root.render(
        <SchreibLeinwand blattId="SW2_LAYERS" zoom={1} onBasisRedraw={onBasisRedraw} onLiveRedraw={onLiveRedraw} />,
      ),
    );

    expect(basisCanvas()).not.toBeNull();
    expect(liveCanvas()).not.toBeNull();
    const initialBasisCalls = onBasisRedraw.mock.calls.length;
    expect(initialBasisCalls).toBe(1);

    // Draw a stroke with 15 pointermove events in one frame: ONLY live canvas redraws (coalesced via rAF); base canvas stays untouched!
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 40, clientY: 80 }));
      for (let i = 1; i <= 15; i++) {
        liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 40 + i * 10, clientY: 80 + i * 4 }));
      }
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    });
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls);
    expect(onLiveRedraw.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(onLiveRedraw.mock.calls.length).toBeLessThanOrEqual(2);

    // Commit stroke on pointerup -> base canvas redraws exactly once and all sampled points are preserved!
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 200, clientY: 140 }));
    });
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls + 1);
    flusheSchreibblaetterFuerBlatt("SW2_LAYERS");
    expect(ladeSchreibblatt("SW2_LAYERS").seiten[0].striche[0].punkte.length).toBeGreaterThanOrEqual(16);

    // Undo -> removes stroke and redraws base canvas.
    const undoBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Rückgängig"]')!;
    const redoBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Wiederherstellen"]')!;
    expect(undoBtn.disabled).toBe(false);
    expect(redoBtn.disabled).toBe(true);
    await act(async () => undoBtn.click());
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls + 2);
    expect(redoBtn.disabled).toBe(false);

    // Redo -> restores stroke and redraws base canvas.
    await act(async () => redoBtn.click());
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls + 3);

    // Grid switch (kariert -> punktiert) -> redraws base canvas and persists per sheet.
    const punktiertBtn = [...host.querySelectorAll<HTMLButtonElement>(".sb-rasterwahl button")].find(
      (b) => b.textContent === "Punktiert",
    )!;
    await act(async () => punktiertBtn.click());
    expect(punktiertBtn.getAttribute("aria-pressed")).toBe("true");
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls + 4);

    // Zoom / resize change -> redraws base canvas at higher HiDPI scale without double-scaling transformed rect.
    rectZoom = 2;
    await act(async () =>
      root.render(
        <SchreibLeinwand blattId="SW2_LAYERS" zoom={2} onBasisRedraw={onBasisRedraw} onLiveRedraw={onLiveRedraw} />,
      ),
    );
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls + 5);
    expect(basisCanvas().width).toBe(800);
    expect(basisCanvas().height).toBe(1132);

    // Stylus tail eraser sweeps over the committed stroke -> erases it and redraws base canvas.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { button: 5, buttons: 32, clientX: 200, clientY: 120 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { button: -1, buttons: 32, clientX: 200, clientY: 320 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { button: 5, buttons: 0, clientX: 200, clientY: 320 }));
    });
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls + 6);
  });

  it("measures untransformed CSS layout size so overview zoom (0.25x) stays sharp and 2x zoom at DPR 2 respects MAX_CANVAS_DPR=4", async () => {
    // (a) Opened at overview zoom (0.25x): transformed bounding rect is 100x141.5, layout is 400x566.
    rectZoom = 0.25;
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    await act(async () => root.render(<SchreibLeinwand blattId="SW2_ZOOM" zoom={0.25} />));
    expect(basisCanvas().width).toBe(400);
    expect(basisCanvas().height).toBe(566);

    // Zooming to 100% stays sharp without needing a ResizeObserver event.
    rectZoom = 1;
    await act(async () => root.render(<SchreibLeinwand blattId="SW2_ZOOM" zoom={1} />));
    expect(basisCanvas().width).toBe(400);
    expect(basisCanvas().height).toBe(566);

    // (b) Zoomed 2x at DPR 2: transformed bounding rect is 800x1132, layout is 400x566 -> clamped at 4x = 1600x2264 (never 3200x4528).
    rectZoom = 2;
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
    await act(async () => root.render(<SchreibLeinwand blattId="SW2_ZOOM" zoom={2} />));
    expect(basisCanvas().width).toBe(1600);
    expect(basisCanvas().height).toBe(2264);
    expect(liveCanvas().width).toBe(1600);
    expect(liveCanvas().height).toBe(2264);
  });

  it("supports seamless multi-page adding/switching and flushes debounced autosave immediately on page switch and unmount", async () => {
    vi.useFakeTimers();

    await act(async () =>
      root.render(<SchreibLeinwand blattId="SW2_MULTI" autosaveMs={500} />),
    );

    expect(host.querySelector(".sb-seite-anzeige")?.textContent).toBe("Seite 1 / 1");

    // Draw stroke on page 1 — debounce has NOT elapsed yet.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 30, clientY: 40 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 90, clientY: 40 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 90, clientY: 40 }));
    });
    // Still buffered (not flushed yet before 500ms).
    expect(ladeSchreibblatt("SW2_MULTI").seiten[0].striche).toHaveLength(0);

    // Click "+ Neue Seite" BEFORE debounce timer fires -> immediately flushes page 1 AND persists page 2!
    const neuBtn = host.querySelector<HTMLButtonElement>(".sb-neue-seite")!;
    await act(async () => neuBtn.click());
    expect(host.querySelector(".sb-seite-anzeige")?.textContent).toBe("Seite 2 / 2");
    const nachWechsel = ladeSchreibblatt("SW2_MULTI");
    expect(nachWechsel.seiten).toHaveLength(2);
    expect(nachWechsel.seiten[0].striche).toHaveLength(1);
    expect(nachWechsel.aktiveSeite).toBe(1);

    // Draw stroke on page 2 and unmount BEFORE debounce timer fires -> unmount flushes page 2!
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 50, clientY: 100 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 140, clientY: 120 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 140, clientY: 120 }));
    });
    expect(ladeSchreibblatt("SW2_MULTI").seiten[1].striche).toHaveLength(0);

    await act(async () => root.unmount());
    const nachUnmount = ladeSchreibblatt("SW2_MULTI");
    expect(nachUnmount.seiten).toHaveLength(2);
    expect(nachUnmount.seiten[0].striche).toHaveLength(1);
    expect(nachUnmount.seiten[1].striche).toHaveLength(1);

    // Remount restores page 2 / 2 and allows switching back to page 1.
    root = createRoot(host);
    await act(async () => root.render(<SchreibLeinwand blattId="SW2_MULTI" autosaveMs={500} />));
    expect(host.querySelector(".sb-seite-anzeige")?.textContent).toBe("Seite 2 / 2");
    const zurueckBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Vorherige Seite"]')!;
    await act(async () => zurueckBtn.click());
    expect(host.querySelector(".sb-seite-anzeige")?.textContent).toBe("Seite 1 / 2");
    expect(ladeSchreibblatt("SW2_MULTI").aktiveSeite).toBe(0);
  });

  it("exports active page as HiDPI PNG via export button including selected grid and strokes", async () => {
    const onExportPng = vi.fn();
    await act(async () =>
      root.render(<SchreibLeinwand blattId="SW2_EXP" titel="Mechanik Blatt 3" onExportPng={onExportPng} />),
    );

    const liniertBtn = [...host.querySelectorAll<HTMLButtonElement>(".sb-rasterwahl button")].find(
      (b) => b.textContent === "Liniert",
    )!;
    await act(async () => liniertBtn.click());

    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 20, clientY: 30 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 80, clientY: 60 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 80, clientY: 60 }));
    });

    const exportBtn = host.querySelector<HTMLButtonElement>(".sb-export-png")!;
    await act(async () => exportBtn.click());
    expect(onExportPng).toHaveBeenCalledTimes(1);
    expect(onExportPng.mock.calls[0][0]).toBe("data:image/png;base64,EXPORT_PAGE");
    expect(onExportPng.mock.calls[0][1]).toBe(1);
    expect(onExportPng.mock.calls[0][2]).toMatch(/mechanik-blatt-3-seite-1\.png/i);
  });

  it("integrates Schreibblatt into LoesungsblattKachel and appends written pages to multi-page PDF export", async () => {
    const blatt: Loesungsblatt = {
      id: "LB_SW2",
      titel: "Elektrodynamik",
      sprache: "de",
      fassung: 1,
      abschnitte: [],
    };
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "loesungsblatt_lesen") return blatt;
      if (cmd === "loesungsblatt_pdf_speichern") return "E/Loesung.pdf";
      return null;
    });

    // Pre-seed a saved stroke on LB_SW2 -> Schreibblatt opens automatically on load!
    let pre = erstelleSchreibblatt("LB_SW2", "kariert");
    pre = fuegeStrichHinzu(pre, {
      id: "PRE1",
      farbe: "#111827",
      basisBreite: 2,
      punkte: [
        { x: 20, y: 20, pressure: 0.5 },
        { x: 100, y: 40, pressure: 0.5 },
      ],
    });
    speichereSchreibblatt(pre);

    await act(async () =>
      root.render(
        <LoesungsblattKachel
          el={{ art: "loesungsblatt", id: "L_SW2", ziel: "LB_SW2", x: 0, y: 0, b: 60, h: 40 }}
          style={{ width: 600 }}
        />,
      ),
    );
    await vi.waitFor(() => expect(host.querySelector(".sb-wurzel")).not.toBeNull());

    // PDF export includes the solution page PLUS the written HiDPI sheet page!
    await act(async () => host.querySelector<HTMLButtonElement>(".lb-pdf")!.click());
    await vi.waitFor(() => expect(host.querySelector(".lb-gespeichert")).not.toBeNull());
    expect(invokeMock).toHaveBeenCalledWith(
      "loesungsblatt_pdf_speichern",
      expect.objectContaining({
        id: "LB_SW2",
        seiten: ["LOESUNG_SEITE_1", "EXPORT_PAGE"],
      }),
    );
  });

  it("supports keyboard Undo/Redo (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z), palm rejection, and flushes pending autosave when blattId changes", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(<SchreibLeinwand blattId="SW2_A" autosaveMs={500} />));

    // Pen stroke activates automatic palm rejection and creates 1 stroke.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { pointerType: "pen", clientX: 20, clientY: 20 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "pen", clientX: 80, clientY: 20 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { pointerType: "pen", clientX: 80, clientY: 20 }));
    });
    // Touch stroke afterwards is ignored by palm rejection.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { pointerType: "touch", clientX: 20, clientY: 60 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { pointerType: "touch", clientX: 80, clientY: 60 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { pointerType: "touch", clientX: 80, clientY: 60 }));
    });

    // Focus moved onto .sb-wurzel on pointerdown so Ctrl+Z targets the writing sheet (not the whiteboard).
    const wurzel = host.querySelector<HTMLElement>(".sb-wurzel")!;
    expect(document.activeElement).toBe(wurzel);

    const whiteboardUndo = vi.fn();
    const fensterTaste = (e: globalThis.KeyboardEvent) => {
      if (!e.defaultPrevented) whiteboardUndo();
    };
    window.addEventListener("keydown", fensterTaste);
    try {
      const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" });
      await act(async () => {
        document.activeElement!.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(true);
      expect(whiteboardUndo).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", fensterTaste);
    }
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Rückgängig"]')!.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Wiederherstellen"]')!.disabled).toBe(false);

    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "y" }),
      );
    });
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Rückgängig"]')!.disabled).toBe(false);

    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" }),
      );
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: true, key: "Z" }),
      );
    });
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Rückgängig"]')!.disabled).toBe(false);

    // Switching blattId before debounce expires flushes SW2_A synchronously (1 pen stroke, 0 touch strokes).
    await act(async () => root.render(<SchreibLeinwand blattId="SW2_B" autosaveMs={500} />));
    const savedA = ladeSchreibblatt("SW2_A");
    expect(savedA.seiten[0].striche).toHaveLength(1);
    expect(savedA.seiten[0].striche[0].farbe).toBe("ink");
  });

  it("preserves full undo/redo history on rapid back-to-back Ctrl+Z and Ctrl+Y in the same tick", async () => {
    await act(async () => root.render(<SchreibLeinwand blattId="SW2_RAPID" autosaveMs={0} />));

    // Draw stroke 1 and stroke 2.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 20, clientY: 20 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 80, clientY: 20 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 80, clientY: 20 }));
    });
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 20, clientY: 80 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 80, clientY: 80 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 80, clientY: 80 }));
    });
    expect(ladeSchreibblatt("SW2_RAPID").seiten[0].striche.length).toBeLessThanOrEqual(2);

    // Two immediate Ctrl+Z presses in the same tick undo both strokes without losing stroke 1 from redo stack.
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" }),
      );
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" }),
      );
    });
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Rückgängig"]')!.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Wiederherstellen"]')!.disabled).toBe(false);

    // Single Ctrl+Y restores ONLY stroke 1 (proving stroke 1 was not overwritten by [s1, s2]).
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "y" }),
      );
    });
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Rückgängig"]')!.disabled).toBe(false);
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Wiederherstellen"]')!.disabled).toBe(false);

    // Undo back to 0, then two immediate Ctrl+Y presses in the same tick restore both strokes.
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" }),
      );
    });
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "y" }),
      );
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "y" }),
      );
    });
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Wiederherstellen"]')!.disabled).toBe(true);
    await act(async () => root.unmount());
    expect(ladeSchreibblatt("SW2_RAPID").seiten[0].striche).toHaveLength(2);
    root = createRoot(host);
  });

  it("shows a visible storage error instead of 'Gespeichert' when localStorage throws QuotaExceededError", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(<SchreibLeinwand blattId="SW2_QUOTA" autosaveMs={200} />));

    const setSpy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    try {
      await act(async () => {
        liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 20, clientY: 20 }));
        liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 80, clientY: 20 }));
        liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 80, clientY: 20 }));
      });
      await act(async () => {
        vi.advanceTimersByTime(250);
      });
      const status = host.querySelector(".sb-speicherstand");
      expect(status).not.toBeNull();
      expect(status?.getAttribute("role")).toBe("alert");
      expect(status?.textContent).toMatch(/fehlgeschlagen/i);
      expect(status?.textContent).not.toMatch(/^Gespeichert$/);
    } finally {
      setSpy.mockRestore();
    }
  });

  it("redraws the static base layer when theme or background surface attributes change live", async () => {
    const onBasisRedraw = vi.fn();
    await act(async () => root.render(<SchreibLeinwand blattId="SW2_THEME" onBasisRedraw={onBasisRedraw} />));
    const startCalls = onBasisRedraw.mock.calls.length;

    await act(async () => {
      document.documentElement.dataset.theme = "dunkel";
      await Promise.resolve();
    });
    expect(onBasisRedraw.mock.calls.length).toBeGreaterThan(startCalls);

    const nachTheme = onBasisRedraw.mock.calls.length;
    await act(async () => {
      document.documentElement.dataset.grundDunkel = "schiefer";
      await Promise.resolve();
    });
    expect(onBasisRedraw.mock.calls.length).toBeGreaterThan(nachTheme);
  });

  it("flushes and appends written pages from all task tiles in order on multi-task PDF export", async () => {
    const multiBlatt: Loesungsblatt = {
      id: "LB_MULTI",
      titel: "Übung 4",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        { id: "a1", art: "gegeben", aufgabe: "1", zeilen: [{ id: "z1", art: "satz", text: "Aufgabe 1", herkunft: "angesagt" }] },
        { id: "a2", art: "gegeben", aufgabe: "2", zeilen: [{ id: "z2", art: "satz", text: "Aufgabe 2", herkunft: "angesagt" }] },
      ],
    };
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "loesungsblatt_lesen") return multiBlatt;
      if (cmd === "loesungsblatt_pdf_speichern") return "E/Multi.pdf";
      return null;
    });
    let exportNr = 0;
    HTMLCanvasElement.prototype.toDataURL = vi.fn((mime?: string) => {
      exportNr += 1;
      return `data:${mime ?? "image/png"};base64,PAGE_${exportNr}`;
    });

    await act(async () =>
      root.render(
        <>
          <LoesungsblattKachel
            el={{ art: "loesungsblatt", id: "L_1", ziel: "LB_MULTI", aufgabe: "1", x: 0, y: 0, b: 60, h: 40 }}
            style={{ width: 600 }}
          />
          <LoesungsblattKachel
            el={{ art: "loesungsblatt", id: "L_2", ziel: "LB_MULTI", aufgabe: "2", x: 70, y: 0, b: 60, h: 40 }}
            style={{ width: 600 }}
          />
        </>,
      ),
    );
    // Both task tiles open their Schreibblatt by default (schreibort "app"); draw un-flushed strokes (within 400ms debounce).
    await vi.waitFor(() => expect(host.querySelectorAll('canvas[data-layer="live"]')).toHaveLength(2));
    const canvases = [...host.querySelectorAll<HTMLCanvasElement>('canvas[data-layer="live"]')];

    await act(async () => {
      canvases[0].dispatchEvent(makePointer("pointerdown", { clientX: 20, clientY: 20 }));
      canvases[0].dispatchEvent(makePointer("pointermove", { clientX: 90, clientY: 20 }));
      canvases[0].dispatchEvent(makePointer("pointerup", { clientX: 90, clientY: 20 }));
      canvases[1].dispatchEvent(makePointer("pointerdown", { clientX: 30, clientY: 40 }));
      canvases[1].dispatchEvent(makePointer("pointermove", { clientX: 110, clientY: 40 }));
      canvases[1].dispatchEvent(makePointer("pointerup", { clientX: 110, clientY: 40 }));
    });

    // Neither task's strokes have hit localStorage yet (debounced).
    expect(ladeSchreibblatt("LB_MULTI::1").seiten[0].striche).toHaveLength(0);
    expect(ladeSchreibblatt("LB_MULTI::2").seiten[0].striche).toHaveLength(0);

    // Click ↓ PDF on Task 2 -> flushes Task 1 AND Task 2 and includes BOTH pages in order!
    const pdfKnoepfe = [...host.querySelectorAll<HTMLButtonElement>(".lb-pdf")];
    await act(async () => pdfKnoepfe[1].click());
    await vi.waitFor(() => expect(host.querySelector(".lb-gespeichert")).not.toBeNull());

    expect(ladeSchreibblatt("LB_MULTI::1").seiten[0].striche).toHaveLength(1);
    expect(ladeSchreibblatt("LB_MULTI::2").seiten[0].striche).toHaveLength(1);
    expect(invokeMock).toHaveBeenCalledWith(
      "loesungsblatt_pdf_speichern",
      expect.objectContaining({
        id: "LB_MULTI",
        seiten: ["LOESUNG_SEITE_1", "PAGE_1", "PAGE_2"],
      }),
    );
  });

  function fakeLiveBlickApi(mehr: Partial<LiveBlickApi> = {}): LiveBlickApi {
    return {
      quellen: vi.fn<() => Promise<QuelleInfo[]>>(async () => [
        { quelle: "blatt", verfuegbar: true, hinweis: null },
      ]),
      starten: vi.fn<(quelle: Quelle) => Promise<LiveStand>>(async (quelle) => ({
        quelle,
        status: "still",
        pausiert: false,
      })),
      stoppen: vi.fn<() => Promise<void>>(async () => {}),
      status: vi.fn<() => Promise<LiveStand>>(async () => ({
        quelle: "blatt",
        status: "still",
        pausiert: false,
      })),
      pause: vi.fn<(pausiert: boolean) => Promise<LiveStand>>(async (pausiert) => ({
        quelle: "blatt",
        status: pausiert ? "pause" : "still",
        pausiert,
      })),
      frame: vi.fn<(pngBase64: string, vertikalDrehen?: boolean) => Promise<LiveStand>>(async () => ({
        quelle: "blatt",
        status: "neu_bereit",
        pausiert: false,
      })),
      schauen: vi.fn(async () => ({ png_base64: "AAAA", zeile: "unten" })),
      fensterOeffnen: vi.fn(async () => {}),
      ...mehr,
    };
  }

  it("SW3: couples 1-click 'Tutor schaut mit' directly to LiveBlickAnschluss without window picker and passes task+page context", async () => {
    const api = fakeLiveBlickApi();
    const onWahlOeffnen = vi.fn();
    const onQuelleWechsel = vi.fn();

    await act(async () =>
      root.render(
        <>
          <LiveBlickAnschluss
            api={api}
            wahlOffen={false}
            streifenOffen={false}
            onWahlOeffnen={onWahlOeffnen}
            onWahlSchliessen={() => {}}
            onQuelleWechsel={onQuelleWechsel}
          />
          <SchreibLeinwand
            blattId="sw3-1"
            brettId="B1"
            aufgabe="2"
            titel="Aufgabe 2: Reflexionsgrad"
          />
        </>,
      ),
    );

    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="sb-liveblick-toggle"]')!;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(toggle.title.trim().length).toBeGreaterThan(0);
    expect(host.querySelector('[data-testid="sb-liveblick-status"]')).toBeNull();

    // 1-click activation: starts source "blatt" directly without window picker or external sheet window.
    await act(async () => {
      toggle.click();
    });

    expect(onWahlOeffnen).not.toHaveBeenCalled();
    expect(api.starten).toHaveBeenCalledTimes(1);
    expect(api.starten).toHaveBeenCalledWith("blatt");
    expect(api.fensterOeffnen).not.toHaveBeenCalled();
    expect(api.frame).toHaveBeenCalledTimes(1);
    expect(api.frame).toHaveBeenCalledWith("data:image/png;base64,EXPORT_PAGE", false);
    expect(onQuelleWechsel).toHaveBeenCalledWith("blatt");

    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector('[data-testid="sb-liveblick-status"]')?.textContent).toBe(
      "Tutor sieht Seite 1 mit",
    );
    const aktualisieren = host.querySelector<HTMLButtonElement>('[data-testid="sb-liveblick-aktualisieren"]')!;
    expect(aktualisieren).not.toBeNull();
    expect(aktualisieren.title.trim().length).toBeGreaterThan(0);

    // Tutor context carries board, task number, title, source, and page number.
    const kontext: {
      ansicht: string;
      brett: { id: string };
      uebung_liveblick?: UebungLiveBlickKontext | null;
    } = {
      ansicht: "tutor",
      brett: { id: "B1" },
    };
    expect(mitUebungLiveBlick(kontext).uebung_liveblick).toEqual({
      brett: "B1",
      aufgabe: "2",
      titel: "Aufgabe 2: Reflexionsgrad",
      quelle: "blatt",
      seite: 1,
    });
  });

  it("SW3: shows calm hint when no LiveBlickAnschluss host is mounted", async () => {
    await act(async () =>
      root.render(<SchreibLeinwand blattId="sw3-no-host" brettId="B1" aufgabe="1" titel="Aufgabe 1" />),
    );
    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="sb-liveblick-toggle"]')!;
    await act(async () => {
      toggle.click();
    });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelector('[data-testid="sb-liveblick-hinweis"]')?.textContent).toContain(
      "nicht verfügbar",
    );
    expect(uebungLiveBlick.stand()).toBeNull();
  });

  it("SW3: debounces live snapshots on writing pause (resets on next stroke, never sends while drawing) and supports manual refresh", async () => {
    vi.useFakeTimers();
    const api = fakeLiveBlickApi();

    await act(async () =>
      root.render(
        <>
          <LiveBlickAnschluss
            api={api}
            wahlOffen={false}
            streifenOffen={false}
            onWahlOeffnen={() => {}}
            onWahlSchliessen={() => {}}
          />
          <SchreibLeinwand blattId="sw3-debounce" brettId="B1" aufgabe="3" titel="Aufgabe 3" />
        </>,
      ),
    );

    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="sb-liveblick-toggle"]')!;
    await act(async () => {
      toggle.click();
    });
    expect(api.frame).toHaveBeenCalledTimes(1); // initial snapshot on activation

    const live = host.querySelector<HTMLCanvasElement>('canvas[data-layer="live"]')!;

    // Stroke 1: drawing itself sends zero frames.
    await act(async () => {
      live.dispatchEvent(makePointer("pointerdown", { clientX: 20, clientY: 20 }));
      live.dispatchEvent(makePointer("pointermove", { clientX: 60, clientY: 30 }));
      live.dispatchEvent(makePointer("pointermove", { clientX: 100, clientY: 40 }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVEBLICK_PAUSE_MS + 500);
    });
    expect(api.frame).toHaveBeenCalledTimes(1); // still drawing -> zero extra frames

    // Lift pen: timer starts (2 s default), does not fire before pause completes.
    await act(async () => {
      live.dispatchEvent(makePointer("pointerup", { clientX: 100, clientY: 40 }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVEBLICK_PAUSE_MS - 400);
    });
    expect(api.frame).toHaveBeenCalledTimes(1);

    // Stroke 2 starts before pause expires -> resets timer cleanly.
    await act(async () => {
      live.dispatchEvent(makePointer("pointerdown", { clientX: 30, clientY: 80 }));
      live.dispatchEvent(makePointer("pointermove", { clientX: 90, clientY: 80 }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(api.frame).toHaveBeenCalledTimes(1);

    await act(async () => {
      live.dispatchEvent(makePointer("pointerup", { clientX: 90, clientY: 80 }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVEBLICK_PAUSE_MS - 100);
    });
    expect(api.frame).toHaveBeenCalledTimes(1);

    // Once the full writing pause elapses after the last pointerup, exactly one snapshot is sent.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(api.frame).toHaveBeenCalledTimes(2);

    // Stroke 3 followed by immediate manual "Aktualisieren" sends immediately and clears the pending timer.
    await act(async () => {
      live.dispatchEvent(makePointer("pointerdown", { clientX: 40, clientY: 120 }));
      live.dispatchEvent(makePointer("pointerup", { clientX: 80, clientY: 120 }));
    });
    const aktualisieren = host.querySelector<HTMLButtonElement>('[data-testid="sb-liveblick-aktualisieren"]')!;
    await act(async () => {
      aktualisieren.click();
    });
    expect(api.frame).toHaveBeenCalledTimes(3);

    // Advancing past debounce must NOT send a duplicate frame.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVEBLICK_PAUSE_MS + 500);
    });
    expect(api.frame).toHaveBeenCalledTimes(3);
  });

  it("SW3: updates page context and sends immediate snapshot on page switch, and cleans up timers/session on stop & unmount", async () => {
    vi.useFakeTimers();
    const api = fakeLiveBlickApi();

    await act(async () =>
      root.render(
        <>
          <LiveBlickAnschluss
            api={api}
            wahlOffen={false}
            streifenOffen={false}
            onWahlOeffnen={() => {}}
            onWahlSchliessen={() => {}}
          />
          <SchreibLeinwand blattId="sw3-pages" brettId="B9" aufgabe="4" titel="Aufgabe 4: Feld" />
        </>,
      ),
    );

    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="sb-liveblick-toggle"]')!;
    await act(async () => {
      toggle.click();
    });
    expect(api.frame).toHaveBeenCalledTimes(1);
    expect(uebungLiveBlick.stand()?.seite).toBe(1);

    // Adding a new page immediately updates status, uebung_liveblick.seite, and sends snapshot.
    const neueSeite = host.querySelector<HTMLButtonElement>(".sb-neue-seite")!;
    await act(async () => {
      neueSeite.click();
    });
    expect(host.querySelector('[data-testid="sb-liveblick-status"]')?.textContent).toBe(
      "Tutor sieht Seite 2 mit",
    );
    expect(uebungLiveBlick.stand()).toEqual({
      brett: "B9",
      aufgabe: "4",
      titel: "Aufgabe 4: Feld",
      quelle: "blatt",
      seite: 2,
    });
    expect(api.frame).toHaveBeenCalledTimes(2);

    // Switching back to page 1 updates context and sends immediately.
    const zurueck = host.querySelector<HTMLButtonElement>('button[aria-label="Vorherige Seite"]')!;
    await act(async () => {
      zurueck.click();
    });
    expect(host.querySelector('[data-testid="sb-liveblick-status"]')?.textContent).toBe(
      "Tutor sieht Seite 1 mit",
    );
    expect(uebungLiveBlick.stand()?.seite).toBe(1);
    expect(api.frame).toHaveBeenCalledTimes(3);

    // Draw a stroke (starts 2s timer), then click toggle again to stop -> cancels timer & stops backend.
    const live = host.querySelector<HTMLCanvasElement>('canvas[data-layer="live"]')!;
    await act(async () => {
      live.dispatchEvent(makePointer("pointerdown", { clientX: 25, clientY: 25 }));
      live.dispatchEvent(makePointer("pointerup", { clientX: 75, clientY: 25 }));
    });
    await act(async () => {
      toggle.click();
    });
    expect(api.stoppen).toHaveBeenCalledTimes(1);
    expect(uebungLiveBlick.stand()).toBeNull();
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVEBLICK_PAUSE_MS + 500);
    });
    expect(api.frame).toHaveBeenCalledTimes(3);

    // Re-activate, start another debounce timer, then unmount SchreibLeinwand -> cleanly stops & cancels timer.
    await act(async () => {
      toggle.click();
    });
    expect(api.frame).toHaveBeenCalledTimes(4);
    await act(async () => {
      live.dispatchEvent(makePointer("pointerdown", { clientX: 30, clientY: 30 }));
      live.dispatchEvent(makePointer("pointerup", { clientX: 80, clientY: 30 }));
    });

    // Unmount only SchreibLeinwand while LiveBlickAnschluss stays mounted.
    await act(async () =>
      root.render(
        <LiveBlickAnschluss
          api={api}
          wahlOffen={false}
          streifenOffen={false}
          onWahlOeffnen={() => {}}
          onWahlSchliessen={() => {}}
        />,
      ),
    );
    expect(api.stoppen).toHaveBeenCalledTimes(2);
    expect(uebungLiveBlick.stand()).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVEBLICK_PAUSE_MS + 500);
    });
    expect(api.frame).toHaveBeenCalledTimes(4);
  });

  it("VF-23: loads and saves strokes via Vault IPC in Tauri mode, survives QuotaExceededError, and reports Vault errors", async () => {
    setzeTauriModus(true);
    const vaultStore = new Map<string, unknown>();
    let pre = erstelleSchreibblatt("SW_VAULT::1", "liniert");
    pre = fuegeStrichHinzu(pre, {
      id: "DISK_1",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 10, y: 10, pressure: 0.5 },
        { x: 50, y: 20, pressure: 0.5 },
      ],
    });
    vaultStore.set("SW_VAULT::1", pre);

    let speichernFehlschlag = false;
    invokeMock.mockImplementation(async (cmd, args) => {
      const a = args as { blattId: string; daten?: unknown };
      if (cmd === "schreibblatt_lesen") return vaultStore.get(a.blattId) ?? null;
      if (cmd === "schreibblatt_speichern") {
        if (speichernFehlschlag) throw new Error("Vault schreibgeschützt");
        vaultStore.set(a.blattId, a.daten);
        return null;
      }
      return null;
    });

    await act(async () => root.render(<SchreibLeinwand blattId="SW_VAULT::1" autosaveMs={0} />));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="sb-strich-info"]')?.textContent).toBe("1 Strich"));

    // Drawing a stroke saves to Vault even when localStorage throws QuotaExceededError.
    const setSpy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    try {
      await act(async () => {
        liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 40, clientY: 80 }));
        liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 120, clientY: 80 }));
        liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 120, clientY: 80 }));
      });
      await vi.waitFor(() => expect(host.querySelector(".sb-speicherstand")?.textContent).toBe("Gespeichert"));
      const gespeichert = vaultStore.get("SW_VAULT::1") as { seiten: Array<{ striche: unknown[] }> };
      expect(gespeichert.seiten[0].striche).toHaveLength(2);
    } finally {
      setSpy.mockRestore();
    }

    // When Vault save fails, status shows a visible alert.
    speichernFehlschlag = true;
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 40, clientY: 120 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 120, clientY: 120 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 120, clientY: 120 }));
    });
    await vi.waitFor(() => expect(host.querySelector(".sb-speicherstand")?.getAttribute("role")).toBe("alert"));
    expect(host.querySelector(".sb-speicherstand")?.textContent).toMatch(/fehlgeschlagen/i);
  });

  it("VF-23: preserves both disk strokes and locally drawn strokes when user draws before async Vault load resolves", async () => {
    setzeTauriModus(true);
    let loeseLesen!: (wert: unknown) => void;
    const diskBlatt = fuegeStrichHinzu(erstelleSchreibblatt("SW_RACE", "kariert"), {
      id: "DISK_RACE",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 10, y: 10, pressure: 0.5 },
        { x: 60, y: 10, pressure: 0.5 },
      ],
    });
    const gespeichert: Array<{ seiten: Array<{ striche: Array<{ id: string }> }> }> = [];
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_lesen") {
        return new Promise((resolve) => {
          loeseLesen = resolve;
        });
      }
      if (cmd === "schreibblatt_speichern") {
        gespeichert.push((args as { daten: { seiten: Array<{ striche: Array<{ id: string }> }> } }).daten);
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    await act(async () => root.render(<SchreibLeinwand blattId="SW_RACE" autosaveMs={0} />));

    // User draws before schreibblatt_lesen resolves.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 40, clientY: 80 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 120, clientY: 80 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 120, clientY: 80 }));
    });
    expect(host.querySelector('[data-testid="sb-strich-info"]')?.textContent).toBe("1 Strich");

    // Now the async Vault load resolves with the existing disk stroke -> merged cleanly to 2 strokes!
    await act(async () => {
      loeseLesen(diskBlatt);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="sb-strich-info"]')?.textContent).toBe("2 Striche"));
    await vi.waitFor(() =>
      expect(gespeichert.at(-1)?.seiten[0].striche.map((s) => s.id)).toContain("DISK_RACE"),
    );
    expect(gespeichert.at(-1)?.seiten[0].striche).toHaveLength(2);
  });

  it("VF-23: exports Vault-persisted handwriting pages from LoesungsblattKachel even when localStorage is empty", async () => {
    setzeTauriModus(true);
    const blatt: Loesungsblatt = {
      id: "LB_VAULT_PDF",
      titel: "Mechanik",
      sprache: "de",
      fassung: 1,
      abschnitte: [],
    };
    let gespeichertesBlatt = erstelleSchreibblatt("LB_VAULT_PDF", "kariert");
    gespeichertesBlatt = fuegeStrichHinzu(gespeichertesBlatt, {
      id: "V1",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 20, y: 20, pressure: 0.5 },
        { x: 100, y: 40, pressure: 0.5 },
      ],
    });
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "loesungsblatt_lesen") return blatt;
      if (cmd === "schreibblatt_lesen" && (args as { blattId?: string })?.blattId === "LB_VAULT_PDF") {
        return gespeichertesBlatt;
      }
      if (cmd === "loesungsblatt_pdf_speichern") return "M/Loesung.pdf";
      return null;
    });

    localStorage.setItem("uebung.schreibort", "papier");
    await act(async () =>
      root.render(
        <LoesungsblattKachel
          el={{ art: "loesungsblatt", id: "L_VP", ziel: "LB_VAULT_PDF", x: 0, y: 0, b: 60, h: 40 }}
          style={{ width: 600 }}
        />,
      ),
    );
    await vi.waitFor(() => expect(host.querySelector(".sb-wurzel")).not.toBeNull());

    await act(async () => host.querySelector<HTMLButtonElement>(".lb-pdf")!.click());
    await vi.waitFor(() => expect(host.querySelector(".lb-gespeichert")).not.toBeNull());
    expect(invokeMock).toHaveBeenCalledWith(
      "loesungsblatt_pdf_speichern",
      expect.objectContaining({
        id: "LB_VAULT_PDF",
        seiten: ["LOESUNG_SEITE_1", "EXPORT_PAGE"],
      }),
    );
  });

  it("VF-23: auto-opens LoesungsblattKachel handwriting sheet in papier mode even under React.StrictMode", async () => {
    setzeTauriModus(true);
    const blatt: Loesungsblatt = {
      id: "LB_STRICT_AUTO",
      titel: "Elektrodynamik",
      sprache: "de",
      fassung: 1,
      abschnitte: [],
    };
    const gespeichertesBlatt = fuegeStrichHinzu(erstelleSchreibblatt("LB_STRICT_AUTO", "kariert"), {
      id: "V_STRICT",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 20, y: 20, pressure: 0.5 },
        { x: 80, y: 30, pressure: 0.5 },
      ],
    });
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "loesungsblatt_lesen") return blatt;
      if (cmd === "schreibblatt_lesen" && (args as { blattId?: string })?.blattId === "LB_STRICT_AUTO") {
        return gespeichertesBlatt;
      }
      return null;
    });

    localStorage.setItem("uebung.schreibort", "papier");
    await act(async () =>
      root.render(
        <StrictMode>
          <LoesungsblattKachel
            el={{ art: "loesungsblatt", id: "L_STRICT", ziel: "LB_STRICT_AUTO", x: 0, y: 0, b: 60, h: 40 }}
            style={{ width: 600 }}
          />
        </StrictMode>,
      ),
    );
    await vi.waitFor(() => expect(host.querySelector(".sb-wurzel")).not.toBeNull());
  });

  it("VF-23: keeps active page during an in-progress pen stroke when async Vault load resolves with another active page", async () => {
    setzeTauriModus(true);
    let loeseLesen!: (wert: unknown) => void;
    let disk = erstelleSchreibblatt("SW_ACTIVE_STROKE", "liniert");
    disk = fuegeSeiteHinzu(disk); // aktiveSeite === 1
    disk = fuegeStrichHinzu(disk, {
      id: "DISK_P2",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 10, y: 10, pressure: 0.5 },
        { x: 50, y: 10, pressure: 0.5 },
      ],
    });
    const gespeichert: Array<{
      aktiveSeite: number;
      seiten: Array<{ striche: Array<{ id: string }> }>;
    }> = [];
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_lesen") {
        return new Promise((resolve) => {
          loeseLesen = resolve;
        });
      }
      if (cmd === "schreibblatt_speichern") {
        gespeichert.push(
          (args as { daten: { aktiveSeite: number; seiten: Array<{ striche: Array<{ id: string }> }> } }).daten,
        );
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    await act(async () => root.render(<SchreibLeinwand blattId="SW_ACTIVE_STROKE" autosaveMs={0} />));

    // User begins drawing on page 0 before async Vault load resolves.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 30, clientY: 40 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 90, clientY: 40 }));
    });

    // Vault load resolves mid-stroke with aktiveSeite: 1 -> must NOT jump away from page 0!
    await act(async () => {
      loeseLesen(disk);
      await Promise.resolve();
    });
    expect(host.querySelector(".sb-seite-anzeige")?.textContent).toBe("Seite 1 / 2");

    // Lifting pen commits the stroke on page 0 while preserving page 1's disk stroke.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 90, clientY: 40 }));
    });
    await vi.waitFor(() => expect(gespeichert.length).toBeGreaterThan(0));
    const zuletzt = gespeichert.at(-1)!;
    expect(zuletzt.aktiveSeite).toBe(0);
    expect(zuletzt.seiten[0].striche).toHaveLength(1);
    expect(zuletzt.seiten[1].striche.map((s) => s.id)).toEqual(["DISK_P2"]);
  });

  it("VF-23: does not resurrect cleared strokes when a remount Vault load resolves after clearing the page", async () => {
    setzeTauriModus(true);
    const disk = fuegeStrichHinzu(erstelleSchreibblatt("SW_NO_RESURRECT", "kariert"), {
      id: "DISK_OLD",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 10, y: 10, pressure: 0.5 },
        { x: 70, y: 10, pressure: 0.5 },
      ],
    });
    // Seed cache as after an earlier visit / remount.
    invokeMock.mockResolvedValue(null);
    expect(await speichereSchreibblattImVault(disk)).toBe(true);

    let loeseLesen!: (wert: unknown) => void;
    const gespeichert: Array<{ seiten: Array<{ striche: Array<{ id: string }> }> }> = [];
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_lesen") {
        return new Promise((resolve) => {
          loeseLesen = resolve;
        });
      }
      if (cmd === "schreibblatt_speichern") {
        gespeichert.push((args as { daten: { seiten: Array<{ striche: Array<{ id: string }> }> } }).daten);
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    await act(async () => root.render(<SchreibLeinwand blattId="SW_NO_RESURRECT" autosaveMs={0} />));
    expect(host.querySelector('[data-testid="sb-strich-info"]')?.textContent).toBe("1 Strich");

    // User clears the page before the remount's async Vault read resolves.
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="sb-seite-leeren"]')!.click();
    });
    expect(host.querySelector('[data-testid="sb-strich-info"]')?.textContent).toBe("0 Striche");

    // Stale read resolves with DISK_OLD -> must NOT resurrect DISK_OLD, and cleared state persists!
    await act(async () => {
      loeseLesen(disk);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(gespeichert.length).toBeGreaterThan(0));
    expect(host.querySelector('[data-testid="sb-strich-info"]')?.textContent).toBe("0 Striche");
    expect(gespeichert.at(-1)?.seiten[0].striche).toHaveLength(0);
  });

  it("VF-23: invalidates stale save status from the departing sheet when blattId switches", async () => {
    setzeTauriModus(true);
    let lehneSpeichernAAb!: (err: Error) => void;
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_lesen") return Promise.resolve(null);
      if (cmd === "schreibblatt_speichern" && (args as { blattId?: string })?.blattId === "SW_A") {
        return new Promise((_resolve, reject) => {
          lehneSpeichernAAb = reject;
        });
      }
      return Promise.resolve(null);
    });

    await act(async () => root.render(<SchreibLeinwand blattId="SW_A" autosaveMs={400} />));
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 20, clientY: 20 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 80, clientY: 20 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 80, clientY: 20 }));
    });

    // Switch to SW_B (triggers flush of SW_A, whose IPC is still pending).
    await act(async () => root.render(<SchreibLeinwand blattId="SW_B" autosaveMs={400} />));
    expect(host.querySelector(".sb-speicherstand")).toBeNull();

    // Now SW_A's save rejects -> SW_B must NOT show SW_A's failure alert.
    await act(async () => {
      lehneSpeichernAAb(new Error("Vault voll"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.querySelector(".sb-speicherstand")).toBeNull();
  });

  it("VF-23: holds immediate saves (+ Neue Seite / grid switch) until initial Vault load merges disk strokes", async () => {
    setzeTauriModus(true);
    let disk = fuegeStrichHinzu(erstelleSchreibblatt("SW_HOLD_IMMEDIATE", "kariert"), {
      id: "DISK_1",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 10, y: 10, pressure: 0.5 },
        { x: 60, y: 10, pressure: 0.5 },
      ],
    });
    disk = fuegeStrichHinzu(disk, {
      id: "DISK_2",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 10, y: 30, pressure: 0.5 },
        { x: 60, y: 30, pressure: 0.5 },
      ],
    });

    let loeseLesen!: (wert: unknown) => void;
    const gespeichert: Array<{ raster: string; seiten: Array<{ striche: Array<{ id: string }> }> }> = [];
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_lesen") {
        return new Promise((resolve) => {
          loeseLesen = resolve;
        });
      }
      if (cmd === "schreibblatt_speichern") {
        gespeichert.push(
          (args as { daten: { raster: string; seiten: Array<{ striche: Array<{ id: string }> }> } }).daten,
        );
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    await act(async () => root.render(<SchreibLeinwand blattId="SW_HOLD_IMMEDIATE" autosaveMs={400} />));

    // User clicks + Neue Seite and switches grid to liniert while schreibblatt_lesen is still in flight.
    await act(async () => {
      host.querySelector<HTMLButtonElement>(".sb-neue-seite")!.click();
      const liniertBtn = [...host.querySelectorAll<HTMLButtonElement>(".sb-rasterwahl button")].find((b) =>
        b.textContent?.includes("Liniert"),
      )!;
      liniertBtn.click();
    });

    // Must NOT have overwritten the Vault prematurely while load is pending.
    expect(gespeichert).toHaveLength(0);

    // Once initial Vault read resolves, disk strokes are merged and immediately persisted with new page + grid.
    await act(async () => {
      loeseLesen(disk);
      await Promise.resolve();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(gespeichert).toHaveLength(1));
    expect(gespeichert[0].raster).toBe("liniert");
    expect(gespeichert[0].seiten).toHaveLength(2);
    expect(gespeichert[0].seiten[0].striche.map((s) => s.id)).toEqual(["DISK_1", "DISK_2"]);
  });

  it("VF-23: defers flush during initial Vault load until merged so PDF export / unmount never clobber disk strokes", async () => {
    setzeTauriModus(true);
    let disk = fuegeStrichHinzu(erstelleSchreibblatt("SW_FLUSH_LOAD", "kariert"), {
      id: "DISK_1",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 10, y: 10, pressure: 0.5 },
        { x: 60, y: 10, pressure: 0.5 },
      ],
    });
    disk = fuegeStrichHinzu(disk, {
      id: "DISK_2",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 10, y: 30, pressure: 0.5 },
        { x: 60, y: 30, pressure: 0.5 },
      ],
    });

    let vaultStand: unknown = disk;
    let ersterLesen = true;
    let loeseErstesLesen!: (wert: unknown) => void;
    const gespeichert: Array<{ seiten: Array<{ striche: Array<{ id: string }> }> }> = [];
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_lesen") {
        if (ersterLesen) {
          ersterLesen = false;
          return new Promise((resolve) => {
            loeseErstesLesen = resolve;
          });
        }
        return Promise.resolve(vaultStand);
      }
      if (cmd === "schreibblatt_speichern") {
        const daten = (args as { daten: { seiten: Array<{ striche: Array<{ id: string }> }> } }).daten;
        vaultStand = daten;
        gespeichert.push(daten);
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    await act(async () => root.render(<SchreibLeinwand blattId="SW_FLUSH_LOAD" autosaveMs={400} />));

    // User draws a local stroke while initial Vault read is still pending.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 25, clientY: 50 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 85, clientY: 50 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 85, clientY: 50 }));
    });

    // External flush (like ↓ PDF or Korrigieren) followed immediately by ladeSchreibblattAusVault.
    flusheSchreibblaetterFuerBlatt("SW_FLUSH_LOAD");
    const exportPromise = ladeSchreibblattAusVault("SW_FLUSH_LOAD");

    // Still no premature overwrite before initial read completes.
    expect(gespeichert).toHaveLength(0);

    // Resolve initial Vault read -> merge-save writes all 3 strokes and export sees all 3 strokes.
    await act(async () => {
      loeseErstesLesen(disk);
      await Promise.resolve();
      await Promise.resolve();
    });
    const exportDaten = await exportPromise;
    expect(gespeichert).toHaveLength(1);
    expect(gespeichert[0].seiten[0].striche).toHaveLength(3);
    expect(gespeichert[0].seiten[0].striche.slice(0, 2).map((s) => s.id)).toEqual(["DISK_1", "DISK_2"]);
    expect(exportDaten.seiten[0].striche).toHaveLength(3);
    expect(exportDaten.seiten[0].striche.slice(0, 2).map((s) => s.id)).toEqual(["DISK_1", "DISK_2"]);
  });

  it("VF-23: merges pending local stroke with in-flight initial Vault load on unmount instead of losing or clobbering strokes", async () => {
    setzeTauriModus(true);
    const disk = fuegeStrichHinzu(erstelleSchreibblatt("SW_UNMOUNT_LOAD", "kariert"), {
      id: "DISK_KEEP",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 15, y: 15, pressure: 0.5 },
        { x: 75, y: 15, pressure: 0.5 },
      ],
    });

    let loeseLesen!: (wert: unknown) => void;
    const gespeichert: Array<{ seiten: Array<{ striche: Array<{ id: string }> }> }> = [];
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_lesen") {
        return new Promise((resolve) => {
          loeseLesen = resolve;
        });
      }
      if (cmd === "schreibblatt_speichern") {
        gespeichert.push((args as { daten: { seiten: Array<{ striche: Array<{ id: string }> }> } }).daten);
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    await act(async () => root.render(<SchreibLeinwand blattId="SW_UNMOUNT_LOAD" autosaveMs={400} />));

    // Draw stroke and unmount while schreibblatt_lesen is still in flight.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 25, clientY: 60 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 85, clientY: 60 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 85, clientY: 60 }));
    });
    await act(async () => {
      root.unmount();
    });
    // Recreate root for afterEach cleanup.
    root = createRoot(host);

    // Must not overwrite disk before load finishes.
    expect(gespeichert).toHaveLength(0);

    // When in-flight load finishes after unmount, merged strokes (DISK_KEEP + local) are persisted.
    loeseLesen(disk);
    await vi.waitFor(() => expect(gespeichert).toHaveLength(1));
    expect(gespeichert[0].seiten[0].striche).toHaveLength(2);
    expect(gespeichert[0].seiten[0].striche[0].id).toBe("DISK_KEEP");
  });

  it("VF-23: flush followed by + Neue Seite / grid switch during open schreibblatt_lesen never lets older merge overwrite Vault or speicherCache", async () => {
    setzeTauriModus(true);
    let disk = fuegeStrichHinzu(erstelleSchreibblatt("SW_FLUSH_THEN_NEW", "kariert"), {
      id: "DISK_1",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 10, y: 10, pressure: 0.5 },
        { x: 60, y: 10, pressure: 0.5 },
      ],
    });
    disk = fuegeStrichHinzu(disk, {
      id: "DISK_2",
      farbe: "ink",
      basisBreite: 2,
      punkte: [
        { x: 10, y: 30, pressure: 0.5 },
        { x: 60, y: 30, pressure: 0.5 },
      ],
    });

    let vaultStand: unknown = disk;
    let ersterLesen = true;
    let loeseErstesLesen!: (wert: unknown) => void;
    const gespeichert: Array<{ raster: string; seiten: Array<{ striche: Array<{ id: string }> }> }> = [];
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_lesen") {
        if (ersterLesen) {
          ersterLesen = false;
          return new Promise((resolve) => {
            loeseErstesLesen = resolve;
          });
        }
        return Promise.resolve(vaultStand);
      }
      if (cmd === "schreibblatt_speichern") {
        const daten = (args as { daten: { raster: string; seiten: Array<{ striche: Array<{ id: string }> }> } }).daten;
        vaultStand = daten;
        gespeichert.push(daten);
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    await act(async () => root.render(<SchreibLeinwand blattId="SW_FLUSH_THEN_NEW" autosaveMs={400} />));

    // Draw stroke, then trigger external flush (schedules merge M1 while initial read is still open).
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 25, clientY: 50 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 85, clientY: 50 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 85, clientY: 50 }));
    });
    flusheSchreibblaetterFuerBlatt("SW_FLUSH_THEN_NEW");

    // Before schreibblatt_lesen resolves, add a page and switch grid (triggers immediate save W_NEW on load resolve).
    await act(async () => {
      host.querySelector<HTMLButtonElement>(".sb-neue-seite")!.click();
      const liniertBtn = [...host.querySelectorAll<HTMLButtonElement>(".sb-rasterwahl button")].find((b) =>
        b.textContent?.includes("Liniert"),
      )!;
      liniertBtn.click();
    });
    expect(gespeichert).toHaveLength(0);

    // Resolve initial Vault read -> M1 must run before W_NEW so Vault & speicherCache keep the newer state.
    await act(async () => {
      loeseErstesLesen(disk);
      await Promise.resolve();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(gespeichert).toHaveLength(2));

    expect(gespeichert[0].raster).toBe("kariert");
    expect(gespeichert[0].seiten).toHaveLength(1);
    expect(gespeichert[1].raster).toBe("liniert");
    expect(gespeichert[1].seiten).toHaveLength(2);
    expect(gespeichert[1].seiten[0].striche).toHaveLength(3);
    expect(gespeichert[1].seiten[0].striche.slice(0, 2).map((s) => s.id)).toEqual(["DISK_1", "DISK_2"]);

    // In-memory speicherCache and subsequent Vault read both reflect W_NEW (never overwritten by M1).
    const imCache = ladeSchreibblatt("SW_FLUSH_THEN_NEW");
    expect(imCache.raster).toBe("liniert");
    expect(imCache.seiten).toHaveLength(2);
    expect(imCache.seiten[0].striche).toHaveLength(3);
    expect(imCache.seiten[0].striche.slice(0, 2).map((s) => s.id)).toEqual(["DISK_1", "DISK_2"]);

    const nachLesen = await ladeSchreibblattAusVault("SW_FLUSH_THEN_NEW");
    expect(nachLesen.raster).toBe("liniert");
    expect(nachLesen.seiten).toHaveLength(2);
    expect(nachLesen.seiten[0].striche).toHaveLength(3);
  });

  it("BF-P01: 200 pointermove events trigger 0 getComputedStyle, <=1 getBoundingClientRect before DOM writes, and <=1 live redraw per frame", async () => {
    const onLiveRedraw = vi.fn();
    const onBasisRedraw = vi.fn();
    await act(async () =>
      root.render(
        <SchreibLeinwand blattId="BFP01_HOT" autosaveMs={500} onLiveRedraw={onLiveRedraw} onBasisRedraw={onBasisRedraw} />,
      ),
    );

    const rafQueue: FrameRequestCallback[] = [];
    let nextRafId = 1;
    const rafMap = new Map<number, FrameRequestCallback>();
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      const id = nextRafId++;
      rafMap.set(id, cb);
      rafQueue.push(cb);
      return id;
    });
    const cafSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      rafMap.delete(id);
    });
    const flushFrame = () => {
      const batch = [...rafMap.entries()];
      rafMap.clear();
      for (const [, cb] of batch) cb(performance.now());
    };

    const gcsSpy = vi.spyOn(window, "getComputedStyle");
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");

    try {
      await act(async () => {
        liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 20, clientY: 20 }));
      });
      gcsSpy.mockClear();
      rectSpy.mockClear();
      onLiveRedraw.mockClear();

      // 200 pointermove events across 10 animation frames (20 moves per frame, each with 3 coalesced samples).
      const frames = 10;
      const perFrame = 20;
      for (let f = 0; f < frames; f++) {
        const beforeFrame = onLiveRedraw.mock.calls.length;
        await act(async () => {
          for (let j = 0; j < perFrame; j++) {
            const idx = f * perFrame + j + 1;
            const ev = makePointer("pointermove", { clientX: 20 + idx, clientY: 20 + (idx % 40) });
            Object.defineProperty(ev, "getCoalescedEvents", {
              value: () => [
                { clientX: 20 + idx - 0.5, clientY: 20 + (idx % 40), pressure: 0.6, pointerType: "pen" },
                { clientX: 20 + idx, clientY: 20 + (idx % 40), pressure: 0.6, pointerType: "pen" },
                { clientX: 20 + idx + 0.5, clientY: 20 + (idx % 40), pressure: 0.6, pointerType: "pen" },
              ],
            });
            liveCanvas().dispatchEvent(ev);
          }
          flushFrame();
        });
        expect(onLiveRedraw.mock.calls.length - beforeFrame).toBeLessThanOrEqual(1);
      }

      expect(gcsSpy).toHaveBeenCalledTimes(0);
      expect(rectSpy.mock.calls.length).toBeLessThanOrEqual(frames * perFrame);

      // Pen mode must not touch .sb-radierer-vorschau layout styles.
      const kreis = host.querySelector<HTMLElement>(".sb-radierer-vorschau")!;
      expect(kreis.hidden).toBe(true);
      expect(kreis.style.left).toBe("");
      expect(kreis.style.top).toBe("");

      await act(async () => {
        liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 230, clientY: 40 }));
      });
      flusheSchreibblaetterFuerBlatt("BFP01_HOT");
      expect(ladeSchreibblatt("BFP01_HOT").seiten[0].striche[0].punkte.length).toBeGreaterThan(100);

      // Eraser mode: read getBoundingClientRect strictly BEFORE writing transform/hidden, never write left/top,
      // and batch coalesced eraser samples into a single setDaten/base redraw.
      const radiererBtn = [...host.querySelectorAll<HTMLButtonElement>(".sb-werkzeugwahl button")].find(
        (b) => b.textContent === "Radierer",
      )!;
      await act(async () => radiererBtn.click());

      // Add a second stroke so one coalesced move can hit two strokes at once.
      const stiftBtn = [...host.querySelectorAll<HTMLButtonElement>(".sb-werkzeugwahl button")].find(
        (b) => b.textContent === "Stift",
      )!;
      await act(async () => stiftBtn.click());
      await act(async () => {
        liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 20, clientY: 200 }));
        liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 120, clientY: 200 }));
        liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 120, clientY: 200 }));
      });
      await act(async () => radiererBtn.click());

      const transformsBeiRead: string[] = [];
      const origRectImpl = rectSpy.getMockImplementation();
      rectSpy.mockImplementation(function (this: HTMLElement) {
        transformsBeiRead.push(kreis.style.transform);
        return origRectImpl
          ? origRectImpl.call(this)
          : ({ top: 0, left: 0, bottom: 566, right: 400, width: 400, height: 566, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
      });

      gcsSpy.mockClear();
      onBasisRedraw.mockClear();
      await act(async () => {
        liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 10, clientY: 10 }));
        const transformVorMove = kreis.style.transform;
        transformsBeiRead.length = 0;
        const ev = makePointer("pointermove", { clientX: 60, clientY: 200 });
        Object.defineProperty(ev, "getCoalescedEvents", {
          value: () => [
            { clientX: 60, clientY: 30, pressure: 0.5, pointerType: "pen" },
            { clientX: 60, clientY: 200, pressure: 0.5, pointerType: "pen" },
          ],
        });
        liveCanvas().dispatchEvent(ev);
        // Single getBoundingClientRect per pointermove, executed strictly before writing the new transform.
        expect(transformsBeiRead).toEqual([transformVorMove]);
        liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 60, clientY: 200 }));
      });
      expect(gcsSpy).toHaveBeenCalledTimes(0);
      expect(kreis.style.left).toBe("");
      expect(kreis.style.top).toBe("");
      expect(kreis.style.transform).toContain("translate3d(");
      expect(kreis.style.transform).toContain("translate(-50%, -50%)");
      // Both strokes erased in a single coalesced pointermove -> exactly 1 base redraw!
      expect(onBasisRedraw).toHaveBeenCalledTimes(1);
    } finally {
      rafSpy.mockRestore();
      cafSpy.mockRestore();
      gcsSpy.mockRestore();
      rectSpy.mockRestore();
    }
  });

  it("BF-P01: releases basisRef and liveRef canvas backing stores (width=0, height=0) on unmount", async () => {
    await act(async () => root.render(<SchreibLeinwand blattId="BFP01_UNMOUNT" zoom={2} />));
    const basis = basisCanvas();
    const live = liveCanvas();
    expect(basis.width).toBeGreaterThan(0);
    expect(basis.height).toBeGreaterThan(0);
    expect(live.width).toBeGreaterThan(0);
    expect(live.height).toBeGreaterThan(0);

    await act(async () => root.unmount());
    expect(basis.width).toBe(0);
    expect(basis.height).toBe(0);
    expect(live.width).toBe(0);
    expect(live.height).toBe(0);
    root = createRoot(host);
  });

  it("BF-P01: quantizes berechneCanvasDpr to 0.25 steps and caps speicherCache LRU at 24 sheets without evicting unsaved entries", async () => {
    expect(berechneCanvasDpr(1, 1.03)).toBe(1);
    expect(berechneCanvasDpr(1, 1.15)).toBe(1.25);
    expect(berechneCanvasDpr(1, 1.38)).toBe(1.5);
    expect(berechneCanvasDpr(2, 1.02)).toBe(2);

    setzeTauriModus(true);
    // Keep one sheet unsaved (failed IPC) so we can verify it is never evicted by LRU pressure.
    invokeMock.mockImplementationOnce(async () => {
      throw new Error("disk full");
    });
    const unsaved = fuegeStrichHinzu(erstelleSchreibblatt("BFP01_UNSAVED"), {
      id: "S_KEEP",
      farbe: "ink",
      basisBreite: 2,
      punkte: [{ x: 10, y: 10, pressure: 0.5 }],
    });
    expect(await speichereSchreibblattImVault(unsaved)).toBe(false);

    invokeMock.mockResolvedValue(null);
    for (let i = 0; i < 40; i++) {
      await speichereSchreibblattImVault(erstelleSchreibblatt(`BFP01_LRU_${i}`));
    }
    expect(speicherCacheGroesseFuerTest()).toBeLessThanOrEqual(24);
    expect(ladeSchreibblatt("BFP01_UNSAVED").seiten[0].striche[0]?.id).toBe("S_KEEP");
  });
});
