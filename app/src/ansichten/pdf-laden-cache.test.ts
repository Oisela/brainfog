// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  istAbbruchFehler,
  ladePdf,
  leerePdfCache,
  MAX_SEITEN_CACHE,
  oeffnePdfGecacht,
  pdfCacheUngueltig,
  pdfSofort,
  unterstuetztModernesPdfJs,
} from "./pdf-laden";

const mockState = vi.hoisted(() => {
  type RenderFn = (
    opts: { canvas: HTMLCanvasElement; viewport: unknown; transform?: number[] },
    seite: number,
  ) => {
    promise: Promise<void>;
    cancel: () => void;
  };
  type TextLayerHooks = {
    render: (onCancel: (fn: () => void) => void) => Promise<void>;
  };
  let nextId = 1;
  const created: Array<{ id: number; destroy: ReturnType<typeof vi.fn>; renderCalls: number[] }> = [];
  let customRender: RenderFn | null = null;
  let customTextContent: { items: unknown[]; styles: Record<string, { fontFamily: string }> } | null = null;
  let customTextLayer: TextLayerHooks | null = null;
  const textLayerCancelSpy = vi.fn();
  const updateModeSpy = vi.fn<(mode: number, id: string | null, mustUpdate: boolean) => Promise<void>>(async () => {});
  const updateParamsSpy = vi.fn();
  const highlightSelectionSpy = vi.fn();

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
        if (customRender) return customRender(opts, seite);
        return { promise: Promise.resolve(), cancel: vi.fn() };
      },
      streamTextContent: () => ({}),
      getTextContent: async () => customTextContent ?? { items: [], styles: {} },
    });

    return {
      promise: Promise.resolve({
        numPages: 30,
        annotationStorage: { onSetModified: null, onResetModified: null, serializable: { map: new Map() } },
        getPage: async (seite: number) => makePage(seite),
      }),
      destroy,
    };
  });

  return {
    getDocument,
    created,
    textLayerCancelSpy,
    updateModeSpy,
    updateParamsSpy,
    highlightSelectionSpy,
    getCustomTextLayer: () => customTextLayer,
    setCustomRender(fn: RenderFn | null) {
      customRender = fn;
    },
    setCustomTextContent(content: { items: unknown[]; styles: Record<string, { fontFamily: string }> } | null) {
      customTextContent = content;
    },
    setCustomTextLayer(hooks: TextLayerHooks | null) {
      customTextLayer = hooks;
    },
    reset() {
      nextId = 1;
      created.length = 0;
      customRender = null;
      customTextContent = null;
      customTextLayer = null;
      textLayerCancelSpy.mockClear();
      updateModeSpy.mockReset();
      updateModeSpy.mockImplementation(async () => {});
      updateParamsSpy.mockClear();
      highlightSelectionSpy.mockClear();
      getDocument.mockClear();
    },
  };
});

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  GlobalWorkerOptions: {},
  AnnotationEditorType: { NONE: 0, HIGHLIGHT: 9, INK: 15 },
  AnnotationEditorParamsType: { HIGHLIGHT_COLOR: 32 },
  PixelsPerInch: { PDF_TO_CSS_UNITS: 96 / 72 },
  getDocument: mockState.getDocument,
  TextLayer: class {
    private onCancel: (() => void) | null = null;
    async render() {
      const hook = mockState.getCustomTextLayer();
      if (hook) {
        return hook.render((fn) => {
          this.onCancel = fn;
        });
      }
    }
    cancel() {
      mockState.textLayerCancelSpy();
      this.onCancel?.();
    }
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
    updateMode(mode: number, id: string | null, mustUpdate: boolean) {
      return mockState.updateModeSpy(mode, id, mustUpdate);
    }
    updateParams(type: number, value: unknown) {
      mockState.updateParamsSpy(type, value);
    }
    highlightSelection(method: string) {
      mockState.highlightSelectionSpy(method);
    }
  },
}));
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url", () => ({ default: "" }));

afterEach(() => {
  leerePdfCache();
  mockState.reset();
});

describe("pdfSofort (3051)", () => {
  const v1 = async () => ({ mtimeMs: 1000, groesse: 4096 });

  it("hands out the cached document before the file was looked at, and says afterwards whether it changed", async () => {
    expect(pdfSofort("datei:v1:d1", v1)).toBeNull();
    const lesen = async () => new ArrayBuffer(16);
    (await oeffnePdfGecacht({ schluessel: "datei:v1:d1", meta: v1, lesen, version: async () => "s1" })).dokument.schliesse();

    const haengt = pdfSofort("datei:v1:d1", () => new Promise(() => {}))!;
    expect(haengt).toMatchObject({ stand: "s1", cacheHit: true });
    expect(await pdfSofort("datei:v1:d1", v1)!.frisch).toBe(true);
    expect(await pdfSofort("datei:v1:d1", async () => ({ mtimeMs: 2000, groesse: 4096 }))!.frisch).toBe(false);
    expect(await pdfSofort("datei:v1:d1", () => Promise.reject(new Error("weg")))!.frisch).toBe(false);
  });

  it("keeps an open document alive while a newer version replaces it in the cache", async () => {
    const lesen = async () => new ArrayBuffer(16);
    (await oeffnePdfGecacht({ schluessel: "datei:v1:d1", meta: v1, lesen })).dokument.schliesse();
    const alt = pdfSofort("datei:v1:d1", v1)!;
    await oeffnePdfGecacht({ schluessel: "datei:v1:d1", meta: async () => ({ mtimeMs: 2000, groesse: 1 }), lesen });
    expect(mockState.created[0].destroy).not.toHaveBeenCalled();
    alt.dokument.schliesse();
    expect(mockState.created[0].destroy).toHaveBeenCalledTimes(1);
  });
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

  it("deduplicates concurrent in-flight loads for the same key and stamp (VF-19)", async () => {
    let resolveLesen!: (buf: ArrayBuffer) => void;
    const lesen = vi.fn(
      () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveLesen = resolve;
        }),
    );
    const meta = vi.fn(async () => ({ mtimeMs: 5000, groesse: 1024 }));
    const version = vi.fn(async () => "sha-dedup");

    const p1 = oeffnePdfGecacht({ schluessel: "pdf:parallel.pdf", meta, lesen, version });
    const p2 = oeffnePdfGecacht({ schluessel: "pdf:parallel.pdf", meta, lesen, version });
    const p3 = oeffnePdfGecacht({ schluessel: "pdf:parallel.pdf", meta, lesen, version });

    // Wait a tick so all three pass meta() before lesen resolves.
    await Promise.resolve();
    await Promise.resolve();
    resolveLesen(new ArrayBuffer(16));

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(lesen).toHaveBeenCalledTimes(1);
    expect(mockState.getDocument).toHaveBeenCalledTimes(1);
    expect(r1.cacheHit).toBe(false);
    expect(r2.cacheHit).toBe(true);
    expect(r3.cacheHit).toBe(true);
    expect(r1.stand).toBe("sha-dedup");
    expect(r2.stand).toBe("sha-dedup");
    expect(r3.stand).toBe("sha-dedup");

    // Closing one handle twice must not double-decrement active count or destroy the cached document.
    r1.dokument.schliesse();
    r1.dokument.schliesse();
    pdfCacheUngueltig("pdf:parallel.pdf");
    expect(mockState.created[0].destroy).not.toHaveBeenCalled();
    r2.dokument.schliesse();
    expect(mockState.created[0].destroy).not.toHaveBeenCalled();
    r3.dokument.schliesse();
    expect(mockState.created[0].destroy).toHaveBeenCalledTimes(1);
  });

  it("destroys loading task and clears in-flight entry when version() rejects in Promise.all (VF-19)", async () => {
    const lesen = vi.fn(async () => new ArrayBuffer(16));
    const meta = async () => ({ mtimeMs: 10, groesse: 16 });
    let fail = true;
    const version = vi.fn(async () => {
      if (fail) throw new Error("hash failed");
      return "sha-ok";
    });

    await expect(
      oeffnePdfGecacht({ schluessel: "pdf:kaputt.pdf", meta, lesen, version }),
    ).rejects.toThrow("hash failed");
    expect(mockState.created[0].destroy).toHaveBeenCalledTimes(1);

    // Subsequent call must start cleanly without reusing the failed in-flight promise.
    fail = false;
    const ok = await oeffnePdfGecacht({ schluessel: "pdf:kaputt.pdf", meta, lesen, version });
    expect(ok.cacheHit).toBe(false);
    expect(ok.stand).toBe("sha-ok");
    expect(lesen).toHaveBeenCalledTimes(2);
    ok.dokument.schliesse();
  });

  it("does not store an in-flight load in the cache if invalidated before it settles (VF-19)", async () => {
    let resolveLesen!: (buf: ArrayBuffer) => void;
    const lesen = vi.fn(
      () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveLesen = resolve;
        }),
    );
    const meta = async () => ({ mtimeMs: 10, groesse: 16 });

    const p = oeffnePdfGecacht({ schluessel: "pdf:inval.pdf", meta, lesen });
    await Promise.resolve();
    await Promise.resolve();
    pdfCacheUngueltig("pdf:inval.pdf");
    resolveLesen(new ArrayBuffer(16));

    const r = await p;
    expect(pdfSofort("pdf:inval.pdf", meta)).toBeNull();
    expect(mockState.created[0].destroy).not.toHaveBeenCalled();
    r.dokument.schliesse();
    expect(mockState.created[0].destroy).toHaveBeenCalledTimes(1);
  });

  it("keeps active count > 0 before inserting into cache so same-tick invalidation does not destroy in-use doc (VF-19)", async () => {
    let resolveVersion!: (v: string) => void;
    let versionPromise!: Promise<string>;
    const lesen = vi.fn(async () => new ArrayBuffer(16));
    const meta = async () => ({ mtimeMs: 42, groesse: 16 });
    const version = vi.fn(() => {
      versionPromise = new Promise<string>((resolve) => {
        resolveVersion = resolve;
      });
      return versionPromise;
    });

    const p1 = oeffnePdfGecacht({ schluessel: "pdf:race.pdf", meta, lesen, version });
    const p2 = oeffnePdfGecacht({ schluessel: "pdf:race.pdf", meta, lesen, version });

    // Wait until version() has been called and Promise.all is subscribed.
    for (let i = 0; i < 6; i++) await Promise.resolve();

    // Fire pdfCacheUngueltig in the microtask right after dokCache.set, before p1/p2 resume from await.
    void versionPromise.then(() => Promise.resolve().then(() => pdfCacheUngueltig("pdf:race.pdf")));
    resolveVersion("sha-race");

    const [r1, r2] = await Promise.all([p1, p2]);
    // Neither caller may receive an already-destroyed document.
    expect(mockState.created[0].destroy).not.toHaveBeenCalled();
    expect(pdfSofort("pdf:race.pdf", meta)).toBeNull();

    r1.dokument.schliesse();
    expect(mockState.created[0].destroy).not.toHaveBeenCalled();
    r2.dokument.schliesse();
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

describe("LRU-Seiten-Canvas-Cap & Render-Cancel-Race-Safety (#2638)", () => {
  it("evicts oldest cached page canvases beyond MAX_SEITEN_CACHE and releases width/height to 0", async () => {
    const drawImage = vi.fn();
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage })) as unknown as typeof origGetContext;
    const offscreenByPage = new Map<number, HTMLCanvasElement>();
    mockState.setCustomRender(({ canvas }, seite) => {
      offscreenByPage.set(seite, canvas);
      return { promise: Promise.resolve(), cancel: vi.fn() };
    });

    try {
      expect(MAX_SEITEN_CACHE).toBe(14);
      const d = await ladePdf(new ArrayBuffer(8));
      const total = MAX_SEITEN_CACHE + 4;
      for (let p = 1; p <= total; p++) {
        await d.vorrendern!(p, 500);
      }

      // Oldest 4 pages were evicted and their backing canvas memory explicitly released.
      for (let p = 1; p <= 4; p++) {
        const c = offscreenByPage.get(p)!;
        expect(c.width).toBe(0);
        expect(c.height).toBe(0);
      }
      // Newest MAX_SEITEN_CACHE pages stay allocated and hit the bitmap cache on zeichne().
      for (let p = 5; p <= total; p++) {
        const c = offscreenByPage.get(p)!;
        expect(c.width).toBeGreaterThan(0);
        expect(c.height).toBeGreaterThan(0);
      }

      const callsBefore = mockState.created[0].renderCalls.length;
      const viewCanvas = document.createElement("canvas");
      await d.zeichne(5, viewCanvas, 500);
      expect(mockState.created[0].renderCalls.length).toBe(callsBefore);
      expect(drawImage).toHaveBeenCalledTimes(1);

      // Evicted page 1 misses the cache and re-renders.
      await d.zeichne(1, viewCanvas, 500);
      expect(mockState.created[0].renderCalls.length).toBe(callsBefore + 1);
      d.schliesse();
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });

  it("never evicts protected viewport pages from the LRU page cache", async () => {
    const drawImage = vi.fn();
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage })) as unknown as typeof origGetContext;
    const offscreenByPage = new Map<number, HTMLCanvasElement>();
    mockState.setCustomRender(({ canvas }, seite) => {
      offscreenByPage.set(seite, canvas);
      return { promise: Promise.resolve(), cancel: vi.fn() };
    });

    try {
      const d = await ladePdf(new ArrayBuffer(8));
      d.schuetzeSeiten!([1, 2]);
      for (let p = 1; p <= MAX_SEITEN_CACHE + 4; p++) {
        await d.vorrendern!(p, 500);
      }

      // Protected pages 1 and 2 remain allocated despite being the oldest entries.
      expect(offscreenByPage.get(1)!.width).toBeGreaterThan(0);
      expect(offscreenByPage.get(1)!.height).toBeGreaterThan(0);
      expect(offscreenByPage.get(2)!.width).toBeGreaterThan(0);
      expect(offscreenByPage.get(2)!.height).toBeGreaterThan(0);

      // Unprotected pages 3..6 were evicted in their place and freed.
      for (let p = 3; p <= 6; p++) {
        expect(offscreenByPage.get(p)!.width).toBe(0);
        expect(offscreenByPage.get(p)!.height).toBe(0);
      }

      const callsBefore = mockState.created[0].renderCalls.length;
      const viewCanvas = document.createElement("canvas");
      await d.zeichne(1, viewCanvas, 500);
      expect(mockState.created[0].renderCalls.length).toBe(callsBefore);
      d.schliesse();
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });

  it("still enforces MAX_SEITEN_CACHE and frees oldest canvases when repeatedly zooming a protected page", async () => {
    const drawImage = vi.fn();
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage })) as unknown as typeof origGetContext;
    const offscreenCanvases: HTMLCanvasElement[] = [];
    mockState.setCustomRender(({ canvas }) => {
      offscreenCanvases.push(canvas);
      return { promise: Promise.resolve(), cancel: vi.fn() };
    });

    try {
      const d = await ladePdf(new ArrayBuffer(8));
      d.schuetzeSeiten!([1]);
      const extra = 5;
      const total = MAX_SEITEN_CACHE + extra;
      for (let i = 0; i < total; i++) {
        await d.vorrendern!(1, 400 + i * 25);
      }
      expect(offscreenCanvases).toHaveLength(total);

      // Oldest 5 zoom levels of protected page 1 were evicted and freed to 0x0.
      for (let i = 0; i < extra; i++) {
        expect(offscreenCanvases[i].width).toBe(0);
        expect(offscreenCanvases[i].height).toBe(0);
      }
      // Newest MAX_SEITEN_CACHE zoom levels stay allocated in the cache.
      for (let i = extra; i < total; i++) {
        expect(offscreenCanvases[i].width).toBeGreaterThan(0);
        expect(offscreenCanvases[i].height).toBeGreaterThan(0);
      }

      const callsBefore = mockState.created[0].renderCalls.length;
      const viewCanvas = document.createElement("canvas");
      // Newest kept zoom level hits cache without calling page.render().
      await d.zeichne(1, viewCanvas, 400 + extra * 25);
      expect(mockState.created[0].renderCalls.length).toBe(callsBefore);
      expect(drawImage).toHaveBeenCalledTimes(1);

      // Evicted zoom level misses cache and re-renders.
      await d.zeichne(1, viewCanvas, 400);
      expect(mockState.created[0].renderCalls.length).toBe(callsBefore + 1);
      d.schliesse();
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });

  it("cancels superseded renders during rapid page switching without race overwrites or error toasts", async () => {
    const cancelledPages: number[] = [];
    const resolvers = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
    const started = new Map<number, () => void>();
    const waitStarted = (seite: number) =>
      new Promise<void>((r) => {
        started.set(seite, r);
      });

    mockState.setCustomRender(({ canvas }, seite) => {
      started.get(seite)?.();
      if (seite === 1) {
        return {
          promise: new Promise<void>((resolve, reject) => {
            resolvers.set(seite, { resolve, reject });
          }),
          cancel: () => {
            cancelledPages.push(seite);
            const err = new Error("render cancelled");
            err.name = "RenderingCancelledException";
            resolvers.get(seite)?.reject(err);
          },
        };
      }
      if (seite === 2) {
        return {
          promise: new Promise<void>((resolve, reject) => {
            resolvers.set(seite, { resolve, reject });
          }),
          cancel: () => {
            cancelledPages.push(seite);
            // Simulate a stale task that resolves on the same tick instead of rejecting.
            canvas.dataset.stale = "page2";
            resolvers.get(seite)?.resolve();
          },
        };
      }
      if (seite === 3) {
        return {
          promise: new Promise<void>((resolve, reject) => {
            resolvers.set(seite, { resolve, reject });
          }),
          cancel: () => {
            cancelledPages.push(seite);
            const err = new Error("aborted");
            err.name = "AbortError";
            resolvers.get(seite)?.reject(err);
          },
        };
      }
      canvas.dataset.rendered = `page${seite}`;
      return { promise: Promise.resolve(), cancel: vi.fn() };
    });

    const d = await ladePdf(new ArrayBuffer(8));
    const canvas = document.createElement("canvas");

    const p1Started = waitStarted(1);
    const r1 = d.zeichne(1, canvas, 500);
    await p1Started;

    const p2Started = waitStarted(2);
    const r2 = d.zeichne(2, canvas, 500);
    await p2Started;

    const p3Started = waitStarted(3);
    const r3 = d.zeichne(3, canvas, 500);
    await p3Started;

    // Rapid jump past page 4 straight to page 5: page 4 never even reaches page.render().
    const r4 = d.zeichne(4, canvas, 500);
    const r5 = d.zeichne(5, canvas, 500);

    await expect(Promise.all([r1, r2, r3, r4, r5])).resolves.toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(cancelledPages).toEqual([1, 2, 3]);
    expect(mockState.created[0].renderCalls).toEqual([1, 2, 3, 5]);
    expect(canvas.dataset.rendered).toBe("page5");
    d.schliesse();
  });

  it("cancels in-flight TextLayer rendering immediately on page switch and swallows AbortException", async () => {
    let textLayerStarted!: () => void;
    const waitTextLayer = new Promise<void>((r) => {
      textLayerStarted = r;
    });
    let firstTextLayer = true;
    mockState.setCustomTextLayer({
      render(onCancel) {
        if (!firstTextLayer) return Promise.resolve();
        firstTextLayer = false;
        textLayerStarted();
        return new Promise<void>((_resolve, reject) => {
          onCancel(() => {
            const err = new Error("text layer aborted");
            err.name = "AbortException";
            reject(err);
          });
        });
      },
    });

    const d = await ladePdf(new ArrayBuffer(8));
    const blatt = document.createElement("div");
    blatt.className = "pdf-blatt";
    const canvas = document.createElement("canvas");
    blatt.append(canvas);

    const first = d.zeichne(1, canvas, 500);
    await waitTextLayer;

    const second = d.zeichne(2, canvas, 500);
    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();
    expect(mockState.textLayerCancelSpy).toHaveBeenCalledTimes(1);
    expect(istAbbruchFehler({ name: "RenderingCancelledException" })).toBe(true);
    expect(istAbbruchFehler({ name: "AbortException" })).toBe(true);
    expect(istAbbruchFehler({ name: "AbortError" })).toBe(true);
    expect(istAbbruchFehler(new Error("boom"))).toBe(false);
    d.schliesse();
  });
});

describe("markiereAuswahl bei Pause oder Schließung (3051)", () => {
  it("aborts highlighting and skips restoring the previous tool when paused during updateMode", async () => {
    const d = await ladePdf(new ArrayBuffer(8));
    const blatt = document.createElement("div");
    blatt.className = "pdf-blatt";
    const canvas = document.createElement("canvas");
    blatt.append(canvas);
    await d.zeichne(1, canvas, 500);

    d.werkzeug!("stift");
    mockState.updateModeSpy.mockClear();

    let highlightFertig!: () => void;
    mockState.updateModeSpy.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          highlightFertig = resolve;
        }),
    );

    const lauf = d.markiereAuswahl!("#FFFF98");
    expect(mockState.updateModeSpy).toHaveBeenCalledWith(9, null, true);

    // Pause tool while updateMode(HIGHLIGHT) is still in flight.
    d.werkzeug!("aus");
    expect(mockState.updateModeSpy).toHaveBeenLastCalledWith(0, null, true);

    highlightFertig();
    await lauf;

    expect(mockState.updateParamsSpy).not.toHaveBeenCalled();
    expect(mockState.highlightSelectionSpy).not.toHaveBeenCalled();
    expect(mockState.updateModeSpy.mock.calls).toEqual([
      [9, null, true],
      [0, null, true],
    ]);
    d.schliesse();
  });

  it("aborts cleanly when closed while updateMode is in flight", async () => {
    const d = await ladePdf(new ArrayBuffer(8));
    const blatt = document.createElement("div");
    blatt.className = "pdf-blatt";
    const canvas = document.createElement("canvas");
    blatt.append(canvas);
    await d.zeichne(1, canvas, 500);

    d.werkzeug!("stift");
    mockState.updateModeSpy.mockClear();

    let highlightFertig!: () => void;
    mockState.updateModeSpy.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          highlightFertig = resolve;
        }),
    );

    const lauf = d.markiereAuswahl!("#FFFF98");
    d.schliesse();

    highlightFertig();
    await expect(lauf).resolves.toBeUndefined();

    expect(mockState.updateParamsSpy).not.toHaveBeenCalled();
    expect(mockState.highlightSelectionSpy).not.toHaveBeenCalled();
    expect(mockState.updateModeSpy.mock.calls).toEqual([[9, null, true]]);
  });
});

