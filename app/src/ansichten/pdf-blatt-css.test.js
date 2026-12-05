// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
// happy-dom has no layout, so this checks the rules: only pdf.js's layers are clipped, not the page.
describe("a PDF page clips pdf.js's layers, not the notes (Prüfer, Runde 2)", () => {
    afterEach(() => {
        document.head.innerHTML = "";
        document.body.innerHTML = "";
    });
    it("lets a note low on a page hang over its edge, while text and editor layer stay inside", () => {
        const stil = document.createElement("style");
        // From the app folder: under happy-dom `?raw` gives CSS empty.
        stil.textContent = ["src/design/tokens.css", "src/ansichten/probepruefung.css"].map((f) => readFileSync(f, "utf8")).join("\n");
        document.head.appendChild(stil);
        document.body.innerHTML = `<div class="pdf-flaeche"><div class="pdf-blatt">
      <canvas></canvas><div class="pdf-auflage"><div class="pdf-notiz"></div></div>
      <div class="pdf-mal"></div><div class="textLayer"></div><div class="annotationEditorLayer"></div>
    </div></div>`;
        const stilVon = (s) => getComputedStyle(document.querySelector(s));
        expect(stilVon(".pdf-blatt").overflow).not.toBe("hidden");
        expect(stilVon(".pdf-auflage").overflow).not.toBe("hidden");
        // The text layer of pdf.js is a pixel wider than the page and made a bar below (F46).
        for (const ebene of [".textLayer", ".annotationEditorLayer", ".pdf-mal"]) {
            expect(stilVon(ebene).overflow).toBe("hidden");
            expect(stilVon(ebene).maxWidth).toBe("100%");
        }
    });
});
