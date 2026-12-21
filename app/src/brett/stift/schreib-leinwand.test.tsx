// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leereHandballenFuerTest } from "./eingabe";
import { ladeSchreibblatt, speichereSchreibblatt, erstelleSchreibblatt, fuegeStrichHinzu } from "./seiten";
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
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
  const origGetRect = HTMLElement.prototype.getBoundingClientRect;

  beforeEach(() => {
    localStorage.clear();
    leereHandballenFuerTest();
    invokeMock.mockReset().mockResolvedValue(null);
    HTMLCanvasElement.prototype.getContext = vi.fn(() => makeCtx() as unknown as CanvasRenderingContext2D) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = vi.fn((mime?: string) => `data:${mime ?? "image/png"};base64,EXPORT_PAGE`);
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
    HTMLCanvasElement.prototype.toDataURL = origToDataURL;
    HTMLElement.prototype.getBoundingClientRect = origGetRect;
    localStorage.clear();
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

    // Draw a stroke with 15 pointermove events: ONLY live canvas redraws; base canvas stays untouched!
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { clientX: 40, clientY: 80 }));
      for (let i = 1; i <= 15; i++) {
        liveCanvas().dispatchEvent(makePointer("pointermove", { clientX: 40 + i * 10, clientY: 80 + i * 4 }));
      }
    });
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls);
    expect(onLiveRedraw.mock.calls.length).toBeGreaterThanOrEqual(15);

    // Commit stroke on pointerup -> base canvas redraws exactly once!
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerup", { clientX: 200, clientY: 140 }));
    });
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls + 1);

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

    // Zoom / resize change -> redraws base canvas at higher HiDPI scale.
    await act(async () =>
      root.render(
        <SchreibLeinwand blattId="SW2_LAYERS" zoom={2} onBasisRedraw={onBasisRedraw} onLiveRedraw={onLiveRedraw} />,
      ),
    );
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls + 5);

    // Stylus tail eraser sweeps over the committed stroke -> erases it and redraws base canvas.
    await act(async () => {
      liveCanvas().dispatchEvent(makePointer("pointerdown", { button: 5, buttons: 32, clientX: 100, clientY: 60 }));
      liveCanvas().dispatchEvent(makePointer("pointermove", { button: -1, buttons: 32, clientX: 100, clientY: 160 }));
      liveCanvas().dispatchEvent(makePointer("pointerup", { button: 5, buttons: 0, clientX: 100, clientY: 160 }));
    });
    expect(onBasisRedraw).toHaveBeenCalledTimes(initialBasisCalls + 6);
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

    // Ctrl+Z undoes, Ctrl+Y redoes, Ctrl+Z undoes, Ctrl+Shift+Z redoes.
    const wurzel = host.querySelector<HTMLElement>(".sb-wurzel")!;
    await act(async () => {
      wurzel.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" }));
    });
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Rückgängig"]')!.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Wiederherstellen"]')!.disabled).toBe(false);

    await act(async () => {
      wurzel.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "y" }));
    });
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Rückgängig"]')!.disabled).toBe(false);

    await act(async () => {
      wurzel.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" }));
      wurzel.dispatchEvent(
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
});
