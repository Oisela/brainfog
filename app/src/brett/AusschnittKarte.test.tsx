// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrettElement } from "../../../typen/BrettElement";
import { leerePdfCache } from "../ansichten/pdf-laden";
import { AusschnittKarte } from "./AusschnittKarte";
import { KamSkalaKontext } from "./stand";

const state = vi.hoisted(() => {
  let activeRenders = 0;
  let maxConcurrentRenders = 0;
  let totalRenders = 0;
  const destroyCalls: number[] = [];
  const renderScales: number[] = [];
  let nextDocId = 1;
  let pendingRead: { resolve: (buf: ArrayBuffer) => void } | null = null;
  let delayRead = false;

  const invoke = vi.fn(async (befehl: string, args: Record<string, unknown>) => {
    if (befehl === "brett_ausschnitt_pdf") return String(args.quelle);
    if (befehl === "pdf_meta") return { mtimeMs: 12345, groesse: 4096 };
    if (befehl === "pdf_lesen") {
      if (delayRead) {
        return await new Promise<ArrayBuffer>((resolve) => {
          pendingRead = { resolve };
        });
      }
      return new ArrayBuffer(32);
    }
    throw new Error(`unexpected invoke: ${befehl}`);
  });

  const getDocument = vi.fn(() => {
    const id = nextDocId++;
    const destroy = vi.fn(async () => {
      destroyCalls.push(id);
    });
    return {
      promise: Promise.resolve({
        numPages: 10,
        annotationStorage: { onSetModified: null, onResetModified: null, serializable: { map: new Map() } },
        getPage: async () => ({
          getViewport: ({ scale }: { scale: number }) => ({
            width: 595 * scale,
            height: 842 * scale,
            scale,
            userUnit: 1,
            rotation: 0,
          }),
          render: ({ viewport }: { viewport: { scale: number } }) => {
            activeRenders++;
            totalRenders++;
            renderScales.push(viewport.scale);
            maxConcurrentRenders = Math.max(maxConcurrentRenders, activeRenders);
            let cancelled = false;
            const promise = new Promise<void>((resolve, reject) => {
              queueMicrotask(() => {
                activeRenders--;
                if (cancelled) {
                  const err = new Error("cancelled");
                  err.name = "RenderingCancelledException";
                  reject(err);
                } else {
                  resolve();
                }
              });
            });
            return {
              promise,
              cancel: () => {
                cancelled = true;
              },
            };
          },
        }),
      }),
      destroy,
    };
  });

  return {
    invoke,
    getDocument,
    destroyCalls,
    renderScales,
    get maxConcurrentRenders() {
      return maxConcurrentRenders;
    },
    get totalRenders() {
      return totalRenders;
    },
    setDelayRead(v: boolean) {
      delayRead = v;
    },
    resolveRead() {
      pendingRead?.resolve(new ArrayBuffer(32));
      pendingRead = null;
    },
    reset() {
      activeRenders = 0;
      maxConcurrentRenders = 0;
      totalRenders = 0;
      destroyCalls.length = 0;
      renderScales.length = 0;
      nextDocId = 1;
      pendingRead = null;
      delayRead = false;
      invoke.mockClear();
      getDocument.mockClear();
    },
  };
});

vi.mock("@tauri-apps/api/core", () => ({
  invoke: state.invoke,
}));

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  GlobalWorkerOptions: {},
  AnnotationEditorType: { NONE: 0, HIGHLIGHT: 9, INK: 15 },
  AnnotationEditorParamsType: { HIGHLIGHT_COLOR: 32 },
  PixelsPerInch: { PDF_TO_CSS_UNITS: 96 / 72 },
  getDocument: state.getDocument,
}));
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url", () => ({ default: "" }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Ausschnitt = Extract<BrettElement, { art: "ausschnitt" }>;

const kachel = (id: string, seite: number, b = 40): Ausschnitt => ({
  art: "ausschnitt",
  id,
  quelle: "Optik/Uebung.pdf",
  seite,
  bereich: { x: 0.1, y: 0.1, b: 0.5, h: 0.25 },
  text: `Aufgabe ${id}`,
  x: 0,
  y: 0,
  b,
  h: 20,
});

async function flushAsync() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("AusschnittKarte PDF-Cache & Serialisierung (VF-19)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    state.reset();
    leerePdfCache();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    leerePdfCache();
    vi.useRealTimers();
  });

  it("loads a shared PDF only once across concurrent tiles, serializes renders, and keeps it cached", async () => {
    state.setDelayRead(true);
    await act(async () => {
      root.render(
        <div>
          <AusschnittKarte el={kachel("a1", 1)} style={{}} />
          <AusschnittKarte el={kachel("a2", 2)} style={{}} />
          <AusschnittKarte el={kachel("a3", 3)} style={{}} />
        </div>,
      );
    });
    await flushAsync();

    // Release the single in-flight IPC read shared by all three tiles.
    state.resolveRead();
    await flushAsync();

    const readCalls = state.invoke.mock.calls.filter(([cmd]) => cmd === "pdf_lesen");
    expect(readCalls).toHaveLength(1);
    expect(state.getDocument).toHaveBeenCalledTimes(1);
    expect(state.destroyCalls).toHaveLength(0);
    expect(state.totalRenders).toBe(3);
    expect(state.maxConcurrentRenders).toBe(1);

    // Every tile finished rendering and shows its canvas.
    for (const id of ["a1", "a2", "a3"]) {
      const card = box.querySelector(`[data-id="${id}"]`)!;
      expect(card.querySelector("canvas")!.hidden).toBe(false);
    }
  });

  it("reuses the cached PDF on tile resize without re-reading bytes or re-parsing", async () => {
    vi.useFakeTimers();

    await act(async () => {
      root.render(<AusschnittKarte el={kachel("r1", 1, 40)} style={{}} />);
    });
    await flushAsync();

    expect(state.invoke.mock.calls.filter(([cmd]) => cmd === "pdf_lesen")).toHaveLength(1);
    expect(state.getDocument).toHaveBeenCalledTimes(1);
    expect(state.totalRenders).toBe(1);

    // Resize the tile and advance past the 300 ms debounce.
    await act(async () => {
      root.render(<AusschnittKarte el={kachel("r1", 1, 55)} style={{}} />);
    });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    await flushAsync();

    expect(state.invoke.mock.calls.filter(([cmd]) => cmd === "pdf_lesen")).toHaveLength(1);
    expect(state.getDocument).toHaveBeenCalledTimes(1);
    expect(state.destroyCalls).toHaveLength(0);
    expect(state.totalRenders).toBe(2);
    expect(box.querySelector('[data-id="r1"] canvas')!.hasAttribute("hidden")).toBe(false);
  });

  it("re-renders cut-out sharply when whiteboard camera zooms in at DPR 1 without re-reading PDF (Karte 3445)", async () => {
    vi.useFakeTimers();
    const altDpr = window.devicePixelRatio;
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
    try {
      await act(async () => {
        root.render(
          <KamSkalaKontext.Provider value={1}>
            <AusschnittKarte el={kachel("z1", 1, 40)} style={{}} />
          </KamSkalaKontext.Provider>,
        );
      });
      await flushAsync();

      const canvas = box.querySelector<HTMLCanvasElement>('[data-id="z1"] canvas')!;
      const initialCssWidth = canvas.style.width;
      expect(Number.parseInt(initialCssWidth, 10)).toBeGreaterThanOrEqual(400);
      expect(canvas.width).toBe(800);
      expect(state.renderScales.at(-1)).toBeGreaterThanOrEqual(2);

      // Zooming out below 1x must not degrade resolution or trigger a redraw.
      await act(async () => {
        root.render(
          <KamSkalaKontext.Provider value={0.5}>
            <AusschnittKarte el={kachel("z1", 1, 40)} style={{}} />
          </KamSkalaKontext.Provider>,
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(350);
      });
      await flushAsync();
      expect(state.totalRenders).toBe(1);

      // Zooming in to 2x on the whiteboard triggers a debounced sharp re-render at 4x backing pixels.
      await act(async () => {
        root.render(
          <KamSkalaKontext.Provider value={2}>
            <AusschnittKarte el={kachel("z1", 1, 40)} style={{}} />
          </KamSkalaKontext.Provider>,
        );
      });
      await act(async () => {
        vi.advanceTimersByTime(350);
      });
      await flushAsync();

      expect(state.totalRenders).toBe(2);
      expect(state.invoke.mock.calls.filter(([cmd]) => cmd === "pdf_lesen")).toHaveLength(1);
      expect(state.getDocument).toHaveBeenCalledTimes(1);
      expect(canvas.style.width).toBe(initialCssWidth);
      expect(canvas.width).toBe(1600);
      expect(state.renderScales.at(-1)).toBeGreaterThanOrEqual(4);
    } finally {
      Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: altDpr });
    }
  });
});
