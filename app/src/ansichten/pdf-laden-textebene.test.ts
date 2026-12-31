// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { ladePdf, pdfRenderDichte } from "./pdf-laden";

// pdf.js itself stays out: only what drawing a page with its layers asks of it.
const { page, textQuellen, strom, beimAufbau, renderAufrufe, config } = vi.hoisted(() => {
  const strom = { strom: true };
  const config = {
    rotation: 0,
    userUnit: 1,
    customRender: null as
      | ((opts: { canvas: HTMLCanvasElement; viewport: unknown; transform?: number[] }) => {
          promise: Promise<void>;
          cancel: () => void;
        })
      | null,
  };
  const sicht = (scale: number) => {
    const unit = config.userUnit;
    const pageWidth = 100;
    const pageHeight = 140;
    const gedreht = config.rotation % 180 !== 0;
    return {
      width: (gedreht ? pageHeight : pageWidth) * scale * unit,
      height: (gedreht ? pageWidth : pageHeight) * scale * unit,
      scale,
      userUnit: unit,
      rotation: config.rotation,
      rawDims: { pageWidth, pageHeight, pageX: 0, pageY: 0 },
      clone: () => sicht(scale),
    };
  };
  const renderAufrufe: { viewport: ReturnType<typeof sicht>; transform?: number[] }[] = [];
  return {
    strom,
    config,
    renderAufrufe,
    textQuellen: [] as unknown[],
    // Where the layer hung while pdf.js filled it.
    beimAufbau: [] as (Element | null)[],
    page: {
      getViewport: ({ scale }: { scale: number }) => sicht(scale),
      render: (opts: { canvas: HTMLCanvasElement; viewport: ReturnType<typeof sicht>; transform?: number[] }) => {
        renderAufrufe.push(opts);
        if (config.customRender) return config.customRender(opts);
        return { promise: Promise.resolve(), cancel() {} };
      },
      streamTextContent: vi.fn(() => strom),
      getTextContent: vi.fn(async () => ({ items: [], styles: {} })),
    },
  };
});
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  GlobalWorkerOptions: {},
  AnnotationEditorType: { NONE: 0, HIGHLIGHT: 9, INK: 15 },
  PixelsPerInch: { PDF_TO_CSS_UNITS: 96 / 72 },
  getDocument: () => ({
    promise: Promise.resolve({ numPages: 10, annotationStorage: {}, getPage: async () => page }),
    destroy: async () => {},
  }),
  TextLayer: class {
    container: HTMLElement;
    constructor(o: { textContentSource: unknown; container: HTMLElement }) {
      textQuellen.push(o.textContentSource);
      this.container = o.container;
    }
    async render() {
      beimAufbau.push(this.container.parentElement);
    }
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

it("builds a page's text layer from the stream, piece by piece and off the page, and lays it on when done (0.8, F8)", async () => {
  const blatt = document.createElement("div");
  blatt.className = "pdf-blatt";
  const canvas = blatt.appendChild(document.createElement("canvas"));
  const d = await ladePdf(new ArrayBuffer(1));

  await d.zeichne(1, canvas, 100);

  // Measured on a 485-page script: the whole text of a dense page (1300 runs) in one go blocked the
  // app 0.4 to 0.65 s per page drawn; pdf.js works a stream off between the worker's messages.
  expect(textQuellen).toEqual([strom]);
  expect(page.streamTextContent).toHaveBeenCalledWith({ includeMarkedContent: true });
  expect(page.getTextContent).not.toHaveBeenCalled();
  // On the page while it grows, the browser would lay out and paint the whole layer with every piece.
  expect(beimAufbau).toEqual([null]);
  expect(blatt.querySelector(".textLayer")).not.toBeNull();
  d.schliesse();
});

it("renders PDF cut-outs at raised HiDPI pixel density while keeping logical CSS width (UG1828)", async () => {
  expect(pdfRenderDichte(1, false)).toBe(1);
  expect(pdfRenderDichte(2, false)).toBe(2);
  expect(pdfRenderDichte(3, false)).toBe(2);
  expect(pdfRenderDichte(1, true)).toBe(2);
  expect(pdfRenderDichte(1.5, true)).toBe(2.25);
  expect(pdfRenderDichte(2, true)).toBe(3);
  expect(pdfRenderDichte(3, true)).toBe(3);

  const altDpr = window.devicePixelRatio;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
  try {
    const canvas = document.createElement("canvas");
    const d = await ladePdf(new ArrayBuffer(1));
    await d.zeichne(1, canvas, 600, { x: 0.1, y: 0.1, b: 0.5, h: 0.25 });
    // Logical CSS width: 600 * 0.5 = 300px; HiDPI 2x cut-out supersamples at 3x -> 900px backing store.
    expect(canvas.style.width).toBe("300px");
    expect(canvas.width).toBe(900);
    expect(canvas.height).toBe(Math.round(140 * 6 * 3 * 0.25));

    // Extreme cut-outs stay capped at 4096px GPU texture edge while preserving logical CSS width.
    await d.zeichne(1, canvas, 2400, { x: 0, y: 0, b: 1, h: 1 });
    expect(canvas.style.width).toBe("2400px");
    expect(Math.max(canvas.width, canvas.height)).toBeLessThanOrEqual(4096);
    d.schliesse();
  } finally {
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: altDpr });
  }
});

it("scales full-page canvas resolution with external board zoom and HiDPI while enforcing caps (#2600)", async () => {
  expect(pdfRenderDichte(1, false, 2)).toBe(2);
  expect(pdfRenderDichte(1.5, false, 1.5)).toBe(2.25);
  expect(pdfRenderDichte(1.5, false, 2)).toBe(3);
  expect(pdfRenderDichte(2, false, 2)).toBe(3);
  expect(pdfRenderDichte(1.5, false, 0.5)).toBe(1.5);

  const altDpr = window.devicePixelRatio;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1.5 });
  try {
    const canvas = document.createElement("canvas");
    const d = await ladePdf(new ArrayBuffer(1));
    await d.zeichne(1, canvas, 600, undefined, 2);
    // Logical CSS width stays 600px, backing store scales by min(1.5 * 2, 3) = 3 -> 1800px.
    expect(canvas.style.width).toBe("600px");
    expect(canvas.width).toBe(1800);
    expect(canvas.height).toBe(Math.round(600 * 1.4 * 3));

    // Extreme width + zoom stays capped at 4096px GPU texture edge while keeping logical CSS width.
    await d.zeichne(1, canvas, 2000, undefined, 3);
    expect(canvas.style.width).toBe("2000px");
    expect(Math.max(canvas.width, canvas.height)).toBeLessThanOrEqual(4096);
    d.schliesse();
  } finally {
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: altDpr });
  }
});

it("scales PDF cut-out canvas resolution with external whiteboard zoom at DPR 1 while capping edges (Karte 3445)", async () => {
  expect(pdfRenderDichte(1, true, 1)).toBe(2);
  expect(pdfRenderDichte(1, true, 0.5)).toBe(2);
  expect(pdfRenderDichte(1, true, 1.5)).toBe(3);
  expect(pdfRenderDichte(1, true, 2)).toBe(4);
  expect(pdfRenderDichte(1, true, 3)).toBe(6);
  expect(pdfRenderDichte(1, true, 4)).toBe(6);
  expect(pdfRenderDichte(2, true, 2)).toBe(6);

  const altDpr = window.devicePixelRatio;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
  try {
    const canvas = document.createElement("canvas");
    const d = await ladePdf(new ArrayBuffer(1));
    await d.zeichne(1, canvas, 600, { x: 0.1, y: 0.1, b: 0.5, h: 0.25 }, 2);
    // Logical CSS width: 600 * 0.5 = 300px; DPR 1 at 2x board zoom renders at 4x -> 1200px backing store.
    expect(canvas.style.width).toBe("300px");
    expect(canvas.width).toBe(1200);
    expect(canvas.height).toBe(Math.round(140 * 6 * 4 * 0.25));

    // Extreme zoomed cut-out stays capped at 4096px GPU texture edge while preserving logical CSS width.
    await d.zeichne(1, canvas, 2000, { x: 0, y: 0, b: 1, h: 1 }, 4);
    expect(canvas.style.width).toBe("2000px");
    expect(Math.max(canvas.width, canvas.height)).toBeLessThanOrEqual(4096);
    d.schliesse();
  } finally {
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: altDpr });
  }
});

it("aligns textLayer scale, userUnit, canvas transform and selection state at DPR 1.5 and zoom (#2409)", async () => {
  const altDpr = window.devicePixelRatio;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1.5 });
  config.rotation = 0;
  config.userUnit = 2;
  renderAufrufe.length = 0;
  try {
    const blatt = document.createElement("div");
    blatt.className = "pdf-blatt";
    document.body.append(blatt);
    const canvas = blatt.appendChild(document.createElement("canvas"));
    const d = await ladePdf(new ArrayBuffer(1));

    // Fractional zoomed CSS width at DPR 1.5 with userUnit = 2 -> basis.width = 200, cssSkala = 601.5 / 200.
    await d.zeichne(1, canvas, 601.5);

    const erwarteteSkala = 601.5 / 200;
    expect(Number(blatt.style.getPropertyValue("--scale-factor"))).toBeCloseTo(erwarteteSkala, 6);
    expect(blatt.style.getPropertyValue("--user-unit")).toBe("2");
    expect(Number(blatt.dataset.basisBreite)).toBe(200);

    // Full page render maps CSS viewport onto exact integer canvas backing pixels with no rounding drift.
    const letzterRender = renderAufrufe.at(-1)!;
    expect(letzterRender.viewport.scale).toBeCloseTo(erwarteteSkala, 6);
    expect(letzterRender.transform).toEqual([
      canvas.width / 601.5,
      0,
      0,
      canvas.height / (280 * erwarteteSkala),
      0,
      0,
    ]);

    // Unrotated textLayer spans 100% × 100% of .pdf-blatt to match the canvas exactly.
    const textLayer = blatt.querySelector<HTMLElement>(".textLayer")!;
    expect(textLayer.style.width).toBe("100%");
    expect(textLayer.style.height).toBe("100%");

    // Selection stabilization toggles `.selecting` on mousedown and resets on pointerup.
    textLayer.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(textLayer.classList.contains("selecting")).toBe(true);
    document.dispatchEvent(new Event("pointerup"));
    expect(textLayer.classList.contains("selecting")).toBe(false);

    // Rotated page keeps pre-rotation dimensions and data-main-rotation for CSS rotation.
    config.rotation = 90;
    config.userUnit = 1;
    await d.zeichne(1, canvas, 700);
    const gedrehtLayer = blatt.querySelector<HTMLElement>(".textLayer")!;
    expect(gedrehtLayer.getAttribute("data-main-rotation")).toBe("90");
    expect(gedrehtLayer.style.width).toBe("calc(var(--total-scale-factor) * 100px)");
    expect(gedrehtLayer.style.height).toBe("calc(var(--total-scale-factor) * 140px)");

    d.schliesse();
    blatt.remove();
  } finally {
    config.rotation = 0;
    config.userUnit = 1;
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: altDpr });
  }
});

it("skips moving endOfContent during selectionchange on Chromium >= 148 (#2409)", async () => {
  const altUa = Object.getOwnPropertyDescriptor(Navigator.prototype, "userAgent");
  const setzeUa = (ua: string) =>
    Object.defineProperty(Navigator.prototype, "userAgent", { configurable: true, get: () => ua });

  const pruefe = async (ua: string) => {
    setzeUa(ua);
    const blatt = document.createElement("div");
    blatt.className = "pdf-blatt";
    document.body.append(blatt);
    const canvas = blatt.appendChild(document.createElement("canvas"));
    const d = await ladePdf(new ArrayBuffer(1));
    await d.zeichne(1, canvas, 200);
    const textLayer = blatt.querySelector<HTMLElement>(".textLayer")!;
    const ende = textLayer.querySelector<HTMLElement>(".endOfContent")!;
    const spanA = document.createElement("span");
    spanA.textContent = "alpha";
    const spanB = document.createElement("span");
    spanB.textContent = "beta";
    textLayer.insertBefore(spanA, ende);
    textLayer.insertBefore(spanB, ende);

    const range = document.createRange();
    range.setStart(spanA.firstChild!, 0);
    range.setEnd(spanA.firstChild!, 5);
    const sel = document.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));

    const verschoben = textLayer.lastChild !== ende;
    const hatSelecting = textLayer.classList.contains("selecting");
    sel.removeAllRanges();
    d.schliesse();
    blatt.remove();
    return { verschoben, hatSelecting };
  };

  try {
    const modern = await pruefe("Mozilla/5.0 Chrome/148.0.0.0 Safari/537.36");
    expect(modern.hatSelecting).toBe(true);
    expect(modern.verschoben).toBe(false);

    const aelter = await pruefe("Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36");
    expect(aelter.hatSelecting).toBe(true);
    expect(aelter.verschoben).toBe(true);
  } finally {
    if (altUa) Object.defineProperty(Navigator.prototype, "userAgent", altUa);
  }
});

it("shares one global text-selection coordinator across pages and documents and cleans up when empty (VF-20)", async () => {
  const docAdd = vi.spyOn(document, "addEventListener");
  const winAdd = vi.spyOn(window, "addEventListener");
  const blaetter: HTMLDivElement[] = [];
  const d1 = await ladePdf(new ArrayBuffer(1));
  const d2 = await ladePdf(new ArrayBuffer(1));

  try {
    // Render 5 pages across two PDF instances -> only 4 document + 1 window global listeners total.
    for (let p = 1; p <= 4; p++) {
      const b = document.createElement("div");
      b.className = "pdf-blatt";
      document.body.append(b);
      blaetter.push(b);
      const c = b.appendChild(document.createElement("canvas"));
      await d1.zeichne(p, c, 200);
    }
    const b2 = document.createElement("div");
    b2.className = "pdf-blatt";
    document.body.append(b2);
    blaetter.push(b2);
    await d2.zeichne(1, b2.appendChild(document.createElement("canvas")), 200);

    const docEvents = docAdd.mock.calls.map((c) => c[0]).filter((e) => ["pointerdown", "pointerup", "keyup", "selectionchange"].includes(e));
    const winEvents = winAdd.mock.calls.map((c) => c[0]).filter((e) => e === "blur");
    expect(docEvents).toHaveLength(4);
    expect(winEvents).toHaveLength(1);

    // Selection on page 2 activates only page 2 and never mutates idle page 1.
    const tl1 = blaetter[0].querySelector<HTMLElement>(".textLayer")!;
    const tl2 = blaetter[1].querySelector<HTMLElement>(".textLayer")!;
    const appendSpy = vi.spyOn(tl1, "append");
    const span = document.createElement("span");
    span.textContent = "hallo";
    tl2.insertBefore(span, tl2.firstChild);
    const range = document.createRange();
    range.setStart(span.firstChild!, 0);
    range.setEnd(span.firstChild!, 5);
    const sel = document.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    expect(tl2.classList.contains("selecting")).toBe(true);
    expect(tl1.classList.contains("selecting")).toBe(false);
    expect(appendSpy).not.toHaveBeenCalled();

    // Closing d1 keeps d2's selection handling intact.
    sel.removeAllRanges();
    d1.schliesse();
    const tlD2 = b2.querySelector<HTMLElement>(".textLayer")!;
    tlD2.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(tlD2.classList.contains("selecting")).toBe(true);
    document.dispatchEvent(new Event("pointerup"));
    expect(tlD2.classList.contains("selecting")).toBe(false);

    // Closing d2 tears down the global coordinator so the next document re-registers cleanly.
    d2.schliesse();
    docAdd.mockClear();
    winAdd.mockClear();
    const d3 = await ladePdf(new ArrayBuffer(1));
    const b3 = document.createElement("div");
    b3.className = "pdf-blatt";
    document.body.append(b3);
    blaetter.push(b3);
    await d3.zeichne(1, b3.appendChild(document.createElement("canvas")), 200);
    expect(docAdd.mock.calls.map((c) => c[0]).filter((e) => e === "selectionchange")).toHaveLength(1);
    expect(winAdd.mock.calls.map((c) => c[0]).filter((e) => e === "blur")).toHaveLength(1);
    d3.schliesse();
  } finally {
    d1.schliesse();
    d2.schliesse();
    for (const b of blaetter) b.remove();
    docAdd.mockRestore();
    winAdd.mockRestore();
  }
});

it("renders cut-outs via zeichneAusschnitt without cancelling or being cancelled by page rendering (VF-20)", async () => {
  const pageCancel = vi.fn();
  const cutCancel = vi.fn();
  let finishPage!: () => void;
  let finishCut!: () => void;
  const pageCanvas = document.createElement("canvas");
  const cutCanvas = document.createElement("canvas");

  config.customRender = ({ canvas }) => {
    if (canvas === pageCanvas) {
      return { promise: new Promise<void>((r) => (finishPage = r)), cancel: pageCancel };
    }
    return { promise: new Promise<void>((r) => (finishCut = r)), cancel: cutCancel };
  };

  const d = await ladePdf(new ArrayBuffer(1));
  try {
    const pagePromise = d.zeichne(1, pageCanvas, 600);
    // Let page render start.
    await Promise.resolve();
    await Promise.resolve();

    const cutPromise = d.zeichneAusschnitt!(1, cutCanvas, 1200, { x: 0.1, y: 0.2, b: 0.5, h: 0.25 }, 1);
    await Promise.resolve();
    await Promise.resolve();

    // Starting zeichneAusschnitt must NOT cancel the visible page render.
    expect(pageCancel).not.toHaveBeenCalled();

    // Calling abbrechen() cancels the page render, NOT the dedicated cut-out capture.
    d.abbrechen?.();
    expect(pageCancel).toHaveBeenCalledTimes(1);
    expect(cutCancel).not.toHaveBeenCalled();

    finishPage();
    finishCut();
    await Promise.all([pagePromise, cutPromise]);
    expect(cutCanvas.width).toBeGreaterThan(0);
    expect(cutCanvas.height).toBeGreaterThan(0);

    // Closing the document cancels an in-flight zeichneAusschnitt.
    const cutCancel2 = vi.fn();
    config.customRender = () => ({ promise: new Promise<void>(() => {}), cancel: cutCancel2 });
    void d.zeichneAusschnitt!(1, cutCanvas, 1200, { x: 0, y: 0, b: 0.5, h: 0.5 }, 1);
    await Promise.resolve();
    await Promise.resolve();
    d.schliesse();
    expect(cutCancel2).toHaveBeenCalledTimes(1);
  } finally {
    config.customRender = null;
    d.schliesse();
  }
});
