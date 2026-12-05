// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { ladePdf } from "./pdf-laden";
// pdf.js itself stays out: the first document is his, the second the newer file from disk.
const pdf = vi.hoisted(() => {
    const dokument = (gespeichert) => ({
        numPages: 1,
        annotationStorage: {
            onSetModified: null,
            onResetModified: null,
            serializable: { map: new Map() },
            setValue: vi.fn(),
        },
        saveDocument: vi.fn(async () => new Uint8Array(gespeichert)),
    });
    return { seins: dokument([1]), frisch: dokument([7, 7]), zerstoert: vi.fn(), geoeffnet: 0 };
});
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
    GlobalWorkerOptions: {},
    AnnotationEditorType: { HIGHLIGHT: 9, INK: 15 },
    getDocument: () => {
        const d = pdf.geoeffnet++ === 0 ? pdf.seins : pdf.frisch;
        return { promise: Promise.resolve(d), destroy: d === pdf.frisch ? pdf.zerstoert : async () => { } };
    },
}));
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url", () => ({ default: "" }));
it("lays every one of his strokes on the newer file and closes it (0.7, C2)", async () => {
    const d = await ladePdf(new ArrayBuffer(1));
    const strich = { annotationType: 15, pageIndex: 0, paths: [[1, 2]] };
    const marker = { annotationType: 9, pageIndex: 2 };
    pdf.seins.annotationStorage.serializable.map.set("s", strich);
    pdf.seins.annotationStorage.serializable.map.set("m", marker);
    const daten = await d.legeAuf(new ArrayBuffer(2));
    expect(pdf.frisch.annotationStorage.setValue.mock.calls).toEqual([
        ["s", strich],
        ["m", marker],
    ]);
    expect(daten).toEqual(new Uint8Array([7, 7]));
    expect(pdf.seins.saveDocument).not.toHaveBeenCalled();
    expect(pdf.zerstoert).toHaveBeenCalledOnce();
});
