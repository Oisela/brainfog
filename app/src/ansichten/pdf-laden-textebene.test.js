// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { ladePdf } from "./pdf-laden";
// pdf.js itself stays out: only what drawing a page with its layers asks of it.
const { page, textQuellen, strom, beimAufbau } = vi.hoisted(() => {
    const strom = { strom: true };
    const sicht = (scale) => ({ width: 100 * scale, height: 140 * scale, scale, clone: () => sicht(scale) });
    return {
        strom,
        textQuellen: [],
        // Where the layer hung while pdf.js filled it.
        beimAufbau: [],
        page: {
            getViewport: ({ scale }) => sicht(scale),
            render: () => ({ promise: Promise.resolve(), cancel() { } }),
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
        destroy: async () => { },
    }),
    TextLayer: class {
        container;
        constructor(o) {
            textQuellen.push(o.textContentSource);
            this.container = o.container;
        }
        async render() {
            beimAufbau.push(this.container.parentElement);
        }
        cancel() { }
    },
    DrawLayer: class {
        setParent() { }
        destroy() { }
    },
    AnnotationEditorLayer: class {
        async render() { }
        destroy() { }
    },
    AnnotationEditorUIManager: class {
        commitOrRemove() { }
        destroy() { }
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
