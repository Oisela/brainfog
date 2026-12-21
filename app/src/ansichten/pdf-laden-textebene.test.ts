// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { ladePdf, pdfRenderDichte } from "./pdf-laden";

// pdf.js itself stays out: only what drawing a page with its layers asks of it.
const { page, textQuellen, strom, beimAufbau, renderAufrufe, config } = vi.hoisted(() => {
  const strom = { strom: true };
  const config = { rotation: 0, userUnit: 1 };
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
      render: (opts: { viewport: ReturnType<typeof sicht>; transform?: number[] }) => {
        renderAufrufe.push(opts);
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
    promise: Promise.resolve({ numPages: 1, annotationStorage: {}, getPage: async () => page }),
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

it("scales full-page PDF render density with external zoom and caps backing canvas against OOM (#2600)", async () => {
  expect(pdfRenderDichte(1.5, false, 1)).toBe(1.5);
  expect(pdfRenderDichte(1.5, false, 0.5)).toBe(1.5);
  expect(pdfRenderDichte(1.5, false, 1.5)).toBe(2.25);
  expect(pdfRenderDichte(1.5, false, 2)).toBe(3);
  expect(pdfRenderDichte(1.5, false, 3)).toBe(4);
  expect(pdfRenderDichte(2, false, 4)).toBe(4);
  expect(pdfRenderDichte(2, false, 1)).toBe(2);
  expect(pdfRenderDichte(3, false, 1)).toBe(2);

  const altDpr = window.devicePixelRatio;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1.5 });
  try {
    const canvas = document.createElement("canvas");
    const d = await ladePdf(new ArrayBuffer(1));
    await d.zeichne(1, canvas, 600, undefined, 2);
    // Logical CSS width stays 600px while backing canvas renders at 1.5 × 2 = 3x (1800px).
    expect(canvas.style.width).toBe("600px");
    expect(canvas.width).toBe(1800);
    expect(canvas.height).toBe(Math.round(140 * 6 * 3));

    // Extreme zoomed full page stays capped at 4096px GPU texture edge against OOM.
    await d.zeichne(1, canvas, 2400, undefined, 4);
    expect(canvas.style.width).toBe("2400px");
    expect(Math.max(canvas.width, canvas.height)).toBeLessThanOrEqual(4096);
    d.schliesse();
  } finally {
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: altDpr });
  }
});
