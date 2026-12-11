// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { ladePdf } from "./pdf-laden";

// pdf.js itself stays out: only what `speichere` asks of the document.
const dok = vi.hoisted(() => ({
  numPages: 1,
  annotationStorage: {
    onSetModified: null as (() => void) | null,
    onResetModified: null as (() => void) | null,
    serializable: { map: new Map<string, { annotationType: number; pageIndex: number }>() },
  },
  saveDocument: vi.fn(async () => new Uint8Array([1])),
}));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  GlobalWorkerOptions: {},
  AnnotationEditorType: { HIGHLIGHT: 9, INK: 15 },
  getDocument: () => ({ promise: Promise.resolve(dok), destroy: async () => {} }),
}));
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url", () => ({ default: "" }));

it("keeps the strokes changed and unreported when writing the file failed (0.7, B2) and notifies beiAenderung", async () => {
  const d = await ladePdf(new ArrayBuffer(1));
  const gemeldet = vi.fn();
  const ab = d.beiAenderung!(gemeldet);
  dok.annotationStorage.serializable.map.set("a", { annotationType: 15, pageIndex: 0 });
  dok.annotationStorage.onSetModified!();
  expect(gemeldet).toHaveBeenCalledTimes(1);
  ab();

  const erster = await d.speichere!();
  expect(erster!.gezeichnet).toEqual([{ seite: 1, werkzeug: "stift" }]);
  // The disk refused the bytes.
  erster!.gescheitert();

  const zweiter = await d.speichere!();
  expect(zweiter!.gezeichnet).toEqual([{ seite: 1, werkzeug: "stift" }]);
  // Written this time: nothing is left to save.
  expect(await d.speichere!()).toBeNull();
});
