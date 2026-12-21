// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ladePdf,
  leerePdfCache,
  oeffnePdfGecacht,
  pdfCacheUngueltig,
  unterstuetztModernesPdfJs,
} from "./pdf-laden";

const mockState = vi.hoisted(() => {
  type RenderFn = (opts: { canvas: HTMLCanvasElement; viewport: unknown; transform?: number[] }) => {
    promise: Promise<void>;
    cancel: () => void;
  };
  let nextId = 1;
  const created: Array<{ id: number; destroy: ReturnType<typeof vi.fn>; renderCalls: number[] }> = [];
  let customRender: RenderFn | null = null;
  let customTextContent: { items: unknown[]; styles: Record<string, { fontFamily: string }> } | null = null;

  const getDocument = vi.fn(() => {
    const id = nextId++;
    const destroy = vi.fn(async () => {});
    const renderCalls: number[] = [];
    const entry = { id, destroy, renderCalls };
    created.push(entry);

    const makePage = (seite: number) => ({
      getViewport: ({ scale }: { scale: number }) => ({
        width: 100 * scale,
        height: 140 * scale,
        scale,
        userUnit: 1,
        rotation: 0,
        rawDims: { pageWidth: 100, pageHeight: 140, pageX: 0, pageY: 0 },
        convertToViewportPoint: (x: number, y: number) => [x * scale, (140 - y) * scale],
        clone: () => ({ width: 100 * scale, height: 140 * scale, scale }),
      }),
      render: (opts: { canvas: HTMLCanvasElement; viewport: unknown; transform?: number[] }) => {
        renderCalls.push(seite);
        if (customRender) return customRender(opts);
        return { promise: Promise.resolve(), cancel: vi.fn() };
      },
      streamTextContent: () => ({}),
      getTextContent: async () => customTextContent ?? { items: [], styles: {} },
    });

    return {
      promise: Promise.resolve({
        numPages: 5,
        annotationStorage: { onSetModified: null, onResetModified: null, serializable: { map: new Map() } },
        getPage: async (seite: number) => makePage(seite),
      }),
      destroy,
    };
  });

  return {
    getDocument,
    created,
    setCustomRender(fn: RenderFn | null) {
      customRender = fn;
    },
    setCustomTextContent(content: { items: unknown[]; styles: Record<string, { fontFamily: string }> } | null) {
      customTextContent = content;
    },
    reset() {
      nextId = 1;
      created.length = 0;
      customRender = null;
      customTextContent = null;
      getDocument.mockClear();
    },
  };
});

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  GlobalWorkerOptions: {},
  AnnotationEditorType: { NONE: 0, HIGHLIGHT: 9, INK: 15 },
  PixelsPerInch: { PDF_TO_CSS_UNITS: 96 / 72 },
  getDocument: mockState.getDocument,
  TextLayer: class {
    async render() {}
    cancel() {}
  },
  DrawLayer: class {
    setParent() {}
    destroy() {}
  },
  AnnotationEditorLayer: class {
    async render() {}
    destroy() {}
  },
  AnnotationEditorUIManager: class {
    commitOrRemove() {}
    destroy() {}
  },
}));
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url", () => ({ default: "" }));

afterEach(() => {
  leerePdfCache();
  mockState.reset();
});

describe("LRU-PDF-Dokument-Cache (#2579)", () => {
  it("reuses the parsed PDFDocumentProxy on cache hit without re-reading bytes or destroying on close", async () => {
    const lesen = vi.fn(async () => new ArrayBuffer(16));
    const version = vi.fn(async () => "sha256-v1");
    const meta = vi.fn(async () => ({ mtimeMs: 1000, groesse: 4096 }));

    const r1 = await oeffnePdfGecacht({ schluessel: "datei:v1:d1", meta, lesen, version });
    expect(r1.cacheHit).toBe(false);
    expect(r1.stand).toBe("sha256-v1");
    expect(lesen).toHaveBeenCalledTimes(1);
    expect(mockState.getDocument).toHaveBeenCalledTimes(1);

    // Closing a cached handle keeps the parsed document alive in RAM.
    r1.dokument.schliesse();
    expect(mockState.created[0].destroy).not.toHaveBeenCalled();

    // Reopening with matching mtime + size hits cache immediately.
    const r2 = await oeffnePdfGecacht({ schluessel: "datei:v1:d1", meta, lesen, version });
    expect(r2.cacheHit).toBe(true);
    expect(r2.stand).toBe("sha256-v1");
    expect(lesen).toHaveBeenCalledTimes(1);
    expect(mockState.getDocument).toHaveBeenCalledTimes(1);
    r2.dokument.schliesse();
  });

  it("invalidates and destroys cached document when mtimeMs or groesse changes", async () => {
    const lesen = vi.fn(async () => new ArrayBuffer(16));
    let aktuellMeta = { mtimeMs: 1000, groesse: 4096 };
    const meta = vi.fn(async () => aktuellMeta);

    const r1 = await oeffnePdfGecacht({ schluessel: "datei:v1:d2", meta, lesen });
    r1.dokument.schliesse();

    // Change mtime -> miss + destroy old document.
    aktuellMeta = { mtimeMs: 2000, groesse: 4096 };
    const r2 = await oeffnePdfGecacht({ schluessel: "datei:v1:d2", meta, lesen });
    expect(r2.cacheHit).toBe(false);
    expect(mockState.created[0].destroy).toHaveBeenCalledTimes(1);
    expect(lesen).toHaveBeenCalledTimes(2);
    r2.dokument.schliesse();

    // Change size -> miss + destroy second document.
    aktuellMeta = { mtimeMs: 2000, groesse: 8192 };
    const r3 = await oeffnePdfGecacht({ schluessel: "datei:v1:d2", meta, lesen });
    expect(r3.cacheHit).toBe(false);
    expect(mockState.created[1].destroy).toHaveBeenCalledTimes(1);
    expect(lesen).toHaveBeenCalledTimes(3);
    r3.dokument.schliesse();
  });

  it("evicts the least-recently-used idle document and calls destroy() when capacity is exceeded", async () => {
    const lesen = vi.fn(async () => new ArrayBuffer(8));
    const meta = async () => ({ mtimeMs: 1, groesse: 8 });

    const a1 = await oeffnePdfGecacht({ schluessel: "A", meta, lesen, maxEintraege: 2 });
    a1.dokument.schliesse();
    const b1 = await oeffnePdfGecacht({ schluessel: "B", meta, lesen, maxEintraege: 2 });
    b1.dokument.schliesse();

    // Touch A so B becomes the least-recently-used entry.
    const a2 = await oeffnePdfGecacht({ schluessel: "A", meta, lesen, maxEintraege: 2 });
    expect(a2.cacheHit).toBe(true);
    a2.dokument.schliesse();

    // Opening C evicts B (index 1), not A (index 0).
    const c1 = await oeffnePdfGecacht({ schluessel: "C", meta, lesen, maxEintraege: 2 });
    expect(c1.cacheHit).toBe(false);
    expect(mockState.created[1].destroy).toHaveBeenCalledTimes(1);
    expect(mockState.created[0].destroy).not.toHaveBeenCalled();
    c1.dokument.schliesse();
  });

  it("defers destroy() until schliesse() when an entry is invalidated while still open", async () => {
    const lesen = vi.fn(async () => new ArrayBuffer(8));
    const meta = async () => ({ mtimeMs: 1, groesse: 8 });

    const r = await oeffnePdfGecacht({ schluessel: "offen", meta, lesen });
    pdfCacheUngueltig("offen");
    expect(mockState.created[0].destroy).not.toHaveBeenCalled();

    r.dokument.schliesse();
    expect(mockState.created[0].destroy).toHaveBeenCalledTimes(1);
  });
});

describe("Seiten-Vorrendern, Bitmap-Cache & Render-Abbruch (#2579)", () => {
  it("blits pre-rendered pages from the bitmap cache without calling page.render() again", async () => {
    const drawImage = vi.fn();
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage })) as unknown as typeof origGetContext;

    try {
      const d = await ladePdf(new ArrayBuffer(8));
      await d.vorrendern!(2, 500);
      expect(mockState.created[0].renderCalls).toEqual([2]);

      const canvas = document.createElement("canvas");
      await d.zeichne(2, canvas, 500);
      // Bitmap cache hit: no second page.render() call, blitted onto visible canvas instead.
      expect(mockState.created[0].renderCalls).toEqual([2]);
      expect(drawImage).toHaveBeenCalledTimes(1);
      expect(canvas.style.width).toBe("500px");

      // Different zoom width misses cache and renders sharply.
      await d.zeichne(2, canvas, 750);
      expect(mockState.created[0].renderCalls).toEqual([2, 2]);

      // External board zoom scale keys the bitmap cache separately and hits when pre-rendered (#2600).
      await d.vorrendern!(3, 500, 2);
      expect(mockState.created[0].renderCalls).toEqual([2, 2, 3]);
      drawImage.mockClear();
      await d.zeichne(3, canvas, 500, undefined, 2);
      expect(mockState.created[0].renderCalls).toEqual([2, 2, 3]);
      expect(drawImage).toHaveBeenCalledTimes(1);
      d.schliesse();
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });

  it("cancels running render tasks cleanly and ignores RenderingCancelledException", async () => {
    const cancelSpy = vi.fn();
    let rejectFirst!: (err: Error) => void;
    let renderGestartet!: () => void;
    const gestartet = new Promise<void>((resolve) => {
      renderGestartet = resolve;
    });
    let calls = 0;
    mockState.setCustomRender(() => {
      calls++;
      if (calls === 1) {
        renderGestartet();
        return {
          promise: new Promise<void>((_resolve, reject) => {
            rejectFirst = reject;
          }),
          cancel: () => {
            cancelSpy();
            const err = new Error("cancelled");
            err.name = "RenderingCancelledException";
            rejectFirst(err);
          },
        };
      }
      return { promise: Promise.resolve(), cancel: vi.fn() };
    });

    const d = await ladePdf(new ArrayBuffer(8));
    const canvas = document.createElement("canvas");
    const first = d.zeichne(1, canvas, 500);
    await gestartet;

    // Superseding render cancels the first task cleanly without throwing.
    const second = d.zeichne(2, canvas, 500);
    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    d.schliesse();
  });

  it("detects modern vs. legacy pdf.js engine support via feature checks", () => {
    // Node/happy-dom lacks OffscreenCanvas and/or ES2025 Map/Uint8Array methods -> falls back to legacy.
    expect(unterstuetztModernesPdfJs()).toBe(false);
  });

  it("defers measureText in stuecke() until a partial match reads enden and caches per run", async () => {
    const { finde } = await import("./pdf-markierung");
    const measureText = vi.fn((t: string) => ({
      width: [...t].reduce((sum, c) => sum + (c === "W" ? 30 : 10), 0),
    }) as TextMetrics);
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const getContext = vi.fn(() => ({ font: "", measureText })) as unknown as typeof origGetContext;
    HTMLCanvasElement.prototype.getContext = getContext;
    mockState.setCustomTextContent({
      items: [
        { str: "aWb", transform: [1, 0, 0, 1, 10, 100], width: 50, height: 10, fontName: "f1" },
        ...Array.from({ length: 50 }, (_, i) => ({
          str: `Wort${i}`,
          transform: [1, 0, 0, 1, 10, 90 - i],
          width: 40,
          height: 10,
          fontName: "f1",
        })),
      ],
      styles: { f1: { fontFamily: "serif" } },
    });

    try {
      const d = await ladePdf(new ArrayBuffer(8));
      const liste = await d.stuecke(1);
      expect(liste).toHaveLength(51);
      expect(getContext).not.toHaveBeenCalled();
      expect(measureText).not.toHaveBeenCalled();

      // Reading enden via finde() measures only the single matched run, and caches it across calls.
      const [box] = finde(liste, "W")!;
      expect(box.x).toBeCloseTo(0.2);
      expect(box.b).toBeCloseTo(0.3);
      const aufrufeNachErstem = measureText.mock.calls.length;
      expect(aufrufeNachErstem).toBe(4); // whole string + 3 chars of "aWb"
      expect(getContext).toHaveBeenCalledTimes(1);

      expect(finde(liste, "W")).toEqual([box]);
      expect(measureText).toHaveBeenCalledTimes(aufrufeNachErstem);
      d.schliesse();
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });
});
