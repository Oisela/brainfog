// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

// happy-dom has no layout, so this checks the rules: only pdf.js's layers are clipped, not the page.
describe("a PDF page clips pdf.js's layers, not the notes (Prüfer, Runde 2)", () => {
  afterEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    document.documentElement.style.removeProperty("--accent-soft");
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
    const stilVon = (s: string) => getComputedStyle(document.querySelector(s)!);
    expect(stilVon(".pdf-blatt").overflow).not.toBe("hidden");
    expect(stilVon(".pdf-auflage").overflow).not.toBe("hidden");
    // The text layer of pdf.js is a pixel wider than the page and made a bar below (F46).
    for (const ebene of [".textLayer", ".annotationEditorLayer", ".pdf-mal"]) {
      expect(stilVon(ebene).overflow).toBe("hidden");
      expect(stilVon(ebene).maxWidth).toBe("100%");
    }
    // Canvas scales smoothly with the page box during pinch/zoom, overriding inline pixel width.
    const canvas = document.querySelector<HTMLCanvasElement>(".pdf-blatt > canvas")!;
    canvas.style.width = "600px";
    expect(getComputedStyle(canvas).width).toBe("100%");
    expect(getComputedStyle(canvas).height).toBe("auto");
  });

  it("applies the unified Brainfog PDF bar style in Tafel/Bühne, Explorer, Tutor and standalone (#2056)", () => {
    const tokens = readFileSync("src/design/tokens.css", "utf8");
    const base = readFileSync("src/design/base.css", "utf8");
    const probe = readFileSync("src/ansichten/probepruefung.css", "utf8");
    const buehne = readFileSync("src/buehne/buehne.css", "utf8");
    const explorer = readFileSync("src/explorer/explorer.css", "utf8");
    const tutor = readFileSync("src/tutor/tutor-seite.css", "utf8");
    const pdfFensterTsx = readFileSync("src/ansichten/PdfFenster.tsx", "utf8");

    // PdfFenster imports its own stylesheet so Tafel/Bühne and all other callers get the same look.
    expect(pdfFensterTsx).toMatch(/import\s+["']\.\/probepruefung\.css["'];/);
    // No duplicated .pdf-leiste overrides in explorer.css or tutor-seite.css.
    expect(explorer).not.toContain(".pdf-leiste");
    expect(tutor).not.toContain(".pdf-leiste");

    const stil = document.createElement("style");
    stil.textContent = [tokens, base, probe, buehne].join("\n");
    document.head.appendChild(stil);
    document.body.innerHTML = `
      <div class="buehne"><div class="applet-buehne-flaeche">
        <section class="pdf-fenster">
          <div class="pdf-leiste">
            <button type="button" aria-label="Vorherige Seite">‹</button>
            <button type="button" aria-label="Textmarker" aria-pressed="true"></button>
            <span class="pdf-zoom"><button type="button">100 %</button></span>
          </div>
          <div class="pdf-flaeche"></div>
        </section>
      </div></div>`;

    const root = getComputedStyle(document.documentElement);
    expect(root.getPropertyValue("--accent-soft").trim()).not.toBe("");
    // happy-dom cannot evaluate color-mix() in computed backgroundColor; probe with a concrete hex
    // to verify the active button still resolves var(--accent-soft) across the full stylesheet cascade.
    document.documentElement.style.setProperty("--accent-soft", "#e3e9e4");
    const leiste = getComputedStyle(document.querySelector(".pdf-leiste")!);
    const knopf = getComputedStyle(document.querySelector('.pdf-leiste button[aria-label="Vorherige Seite"]')!);
    const aktiv = getComputedStyle(document.querySelector('.pdf-leiste button[aria-pressed="true"]')!);
    const zoom = getComputedStyle(document.querySelector(".pdf-leiste .pdf-zoom")!);
    const fenster = getComputedStyle(document.querySelector(".applet-buehne-flaeche > .pdf-fenster")!);

    expect(leiste.backgroundColor).toBe(root.getPropertyValue("--faint").trim());
    expect(knopf.borderColor).toBe("transparent");
    expect(aktiv.backgroundColor).toBe("#e3e9e4");
    document.documentElement.style.removeProperty("--accent-soft");
    expect(aktiv.boxShadow).toBe("none");
    expect(zoom.order).toBe("1");
    expect(fenster.minHeight).toMatch(/^0(px)?$/);
  });

  it("resets tabular-nums on .textLayer and avoids clipping 90/270-deg rotated text layers (#2409)", () => {
    const stil = document.createElement("style");
    stil.textContent = ["src/design/tokens.css", "src/design/base.css", "src/ansichten/probepruefung.css"]
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    document.body.innerHTML = `<div class="pdf-flaeche">
      <div class="pdf-blatt"><div class="textLayer"></div></div>
      <div class="pdf-blatt"><div class="textLayer" data-main-rotation="90"></div></div>
    </div>`;
    const normal = getComputedStyle(document.querySelector(".textLayer:not([data-main-rotation])")!);
    const gedreht = getComputedStyle(document.querySelector('.textLayer[data-main-rotation="90"]')!);
    expect(normal.fontVariantNumeric).toBe("normal");
    expect(gedreht.maxWidth).toBe("none");
    expect(gedreht.maxHeight).toBe("none");
  });

  it("softens PDF highlight corners and avoids evenodd overlap cutouts (#2603)", () => {
    const stil = document.createElement("style");
    stil.textContent = ["src/design/tokens.css", "src/ansichten/probepruefung.css"]
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    document.body.innerHTML = `<div class="pdf-blatt">
      <div class="canvasWrapper pdf-mal"><svg class="highlight"></svg><svg class="highlight free"></svg></div>
      <div class="pdf-auflage"><div class="pdf-marke"></div></div>
    </div>`;
    const root = getComputedStyle(document.documentElement);
    const rXs = root.getPropertyValue("--r-xs").trim();
    const marke = getComputedStyle(document.querySelector(".pdf-marke")!);
    const textHl = getComputedStyle(document.querySelector(".pdf-mal svg.highlight:not(.free)")!);
    const freeHl = getComputedStyle(document.querySelector(".pdf-mal svg.highlight.free")!);
    expect(marke.borderRadius).toBe(rXs);
    expect(textHl.fillRule).toBe("nonzero");
    expect(textHl.borderRadius).toBe(rXs);
    expect(freeHl.strokeLinecap).toBe("round");
    expect(freeHl.strokeLinejoin).toBe("round");
  });
});
