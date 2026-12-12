// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { ladePdf, pdfRenderDichte } from "./pdf-laden";

// pdf.js itself stays out: only what drawing a page with its layers asks of it.
const { page, textQuellen, strom, beimAufbau } = vi.hoisted(() => {
  const strom = { strom: true };
  const sicht = (scale: number) => ({ width: 100 * scale, height: 140 * scale, scale, clone: () => sicht(scale) });
  return {
    strom,
    textQuellen: [] as unknown[],
    // Where the layer hung while pdf.js filled it.
    beimAufbau: [] as (Element | null)[],
    page: {
      getViewport: ({ scale }: { scale: number }) => sicht(scale),
      render: () => ({ promise: Promise.resolve(), cancel() {} }),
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
