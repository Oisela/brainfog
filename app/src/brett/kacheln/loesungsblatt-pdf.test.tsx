// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Loesungsblatt } from "./Loesungsblatt";

const { toCanvasMock } = vi.hoisted(() => ({
  toCanvasMock: vi.fn(),
}));

vi.mock("html-to-image", () => ({
  toCanvas: toCanvasMock,
}));

vi.mock("./loesungsblatt-schriften", () => ({
  SCHRIFTEN: "@font-face{font-family:'Mock';src:url(data:font/woff2;base64,AA);}",
}));

import { A4_BREITE, A4_HOEHE, seitenAlsJpeg, seitenUmbrueche } from "./loesungsblatt-pdf";

function erstelleMehrseitenBlatt(): Loesungsblatt {
  return {
    id: "LB-1960",
    titel: "Gauß: Vollkugel und Linienladung",
    sprache: "de",
    fassung: 1,
    abschnitte: Array.from({ length: 6 }, (_, i) => ({
      id: `s-${i + 1}`,
      art: "schritt" as const,
      aufgabe: "1",
      teil: String.fromCharCode(97 + i),
      titel: `Abschnitt ${i + 1}`,
      zeilen: [
        {
          id: `z-${i + 1}-1`,
          art: "satz" as const,
          text: `Erläuterung zu Teil ${i + 1}.`,
          herkunft: "vorbereitet" as const,
        },
        {
          id: `z-${i + 1}-2`,
          art: "formel" as const,
          formel: `$E_${i + 1}(r) = \\frac{Q}{4\\pi\\varepsilon_0 r^2}$`,
          herkunft: "vorbereitet" as const,
        },
      ],
    })),
  };
}

describe("loesungsblatt-pdf (#1960)", () => {
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
  const origScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
  const origGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;

  beforeEach(() => {
    toCanvasMock.mockReset();
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () =>
        ({
          fillStyle: "",
          fillRect: vi.fn(),
          drawImage: vi.fn(),
        }) as unknown as CanvasRenderingContext2D,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(() => "data:image/jpeg;base64,SEITE_OK");
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = origGetContext;
    HTMLCanvasElement.prototype.toDataURL = origToDataURL;
    if (origScrollHeight) Object.defineProperty(HTMLElement.prototype, "scrollHeight", origScrollHeight);
    else delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
    HTMLElement.prototype.getBoundingClientRect = origGetBoundingClientRect;
  });

  it("renders multi-page sheets page-by-page (A4 height) instead of one oversized toCanvas call (#1960)", async () => {
    // Simulate a 3-page layout (2800 px tall, each block 180 px tall) so seitenUmbrueche splits into 3 pages.
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get() {
        return this.classList?.contains("lb-druck") ? 2800 : 180;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.classList?.contains("lb-druck")) {
        return { top: 0, bottom: 2800, left: 0, right: A4_BREITE, width: A4_BREITE, height: 2800, x: 0, y: 0, toJSON: () => ({}) };
      }
      const root = this.closest(".lb-druck");
      const bloecke = root ? [...root.querySelectorAll(".lb-titel, .lb-ueberschrift, .lb-zeile")] : [];
      const idx = bloecke.indexOf(this);
      const top = idx >= 0 ? idx * 140 : 0;
      return { top, bottom: top + 130, left: 0, right: A4_BREITE, width: A4_BREITE, height: 130, x: 0, y: top, toJSON: () => ({}) };
    };

    toCanvasMock.mockImplementation(async (_node: HTMLElement, opts?: { width?: number; height?: number; pixelRatio?: number }) => {
      const c = document.createElement("canvas");
      const ratio = opts?.pixelRatio ?? 2;
      c.width = (opts?.width ?? A4_BREITE) * ratio;
      c.height = (opts?.height ?? A4_HOEHE) * ratio;
      return c;
    });

    const seiten = await seitenAlsJpeg(erstelleMehrseitenBlatt());
    expect(seiten.length).toBeGreaterThanOrEqual(2);
    expect(toCanvasMock).toHaveBeenCalledTimes(seiten.length);
    for (const [, opts] of toCanvasMock.mock.calls) {
      expect(opts?.width).toBe(A4_BREITE);
      expect(opts?.height).toBeLessThanOrEqual(A4_HOEHE);
    }
  });

  it("retries at pixelRatio 1 when html-to-image rejects with a DOM Event and throws a readable Error if all attempts fail (#1960)", async () => {
    // First attempt rejects with a raw DOM Event (as html-to-image's img.onerror does), fallback at pixelRatio 1 succeeds.
    toCanvasMock
      .mockRejectedValueOnce(new Event("error"))
      .mockImplementationOnce(async (_node: HTMLElement, opts?: { width?: number; height?: number; pixelRatio?: number }) => {
        expect(opts?.pixelRatio).toBe(1);
        const c = document.createElement("canvas");
        c.width = opts?.width ?? A4_BREITE;
        c.height = opts?.height ?? A4_HOEHE;
        return c;
      });

    const seiten = await seitenAlsJpeg(erstelleMehrseitenBlatt());
    expect(seiten).toEqual(["SEITE_OK"]);

    // When both attempts reject with a DOM Event, throw a readable Error (never raw Event / "[object Event]").
    toCanvasMock.mockRejectedValue(new Event("error"));
    await expect(seitenAlsJpeg(erstelleMehrseitenBlatt())).rejects.toThrow(/PDF-Seite|gerendert/i);
  });

  it("terminates on degenerate page heights or top margins >= page height", () => {
    expect(seitenUmbrueche([], 1000, 0)).toEqual([1000]);
    expect(seitenUmbrueche([], 1000, -10)).toEqual([1000]);
    expect(seitenUmbrueche([], 1000, 100, 100)).toEqual([100, 1000]);
    expect(seitenUmbrueche([], 1000, 100, 150)).toEqual([100, 1000]);
  });

  it("applies the selected style as data-loesung-stil on the print container (LB1987)", async () => {
    const geseheneStile: (string | undefined)[] = [];
    toCanvasMock.mockImplementation(async (node: HTMLElement, opts?: { width?: number; height?: number; pixelRatio?: number }) => {
      geseheneStile.push(node.dataset.loesungStil);
      const c = document.createElement("canvas");
      const ratio = opts?.pixelRatio ?? 2;
      c.width = (opts?.width ?? A4_BREITE) * ratio;
      c.height = (opts?.height ?? A4_HOEHE) * ratio;
      return c;
    });

    localStorage.clear();
    await seitenAlsJpeg(erstelleMehrseitenBlatt());
    await seitenAlsJpeg(erstelleMehrseitenBlatt(), "kompakt");
    localStorage.setItem("lern.loesungsblatt.stil", "ausfuehrlich");
    await seitenAlsJpeg(erstelleMehrseitenBlatt());
    localStorage.clear();

    expect(geseheneStile).toEqual(["standard", "kompakt", "ausfuehrlich"]);
  });

  it("throws a clear error and cleans up DOM when canvas getContext('2d') returns null (#2611)", async () => {
    HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    // Return a 1x canvas so canvasAlsJpeg must rescale via a second canvas and call getContext('2d').
    toCanvasMock.mockImplementationOnce(async () => {
      const c = document.createElement("canvas");
      c.width = A4_BREITE;
      c.height = A4_HOEHE;
      return c;
    });

    await expect(seitenAlsJpeg(erstelleMehrseitenBlatt())).rejects.toThrow(/Canvas-Kontext/i);
    expect(document.querySelector(".lb-druck")).toBeNull();
  });

  it("forces light tokens on .lb-druck in active dark mode (#2957)", async () => {
    const tokensCss = readFileSync(resolve(__dirname, "../../design/tokens.css"), "utf8");
    const stilEl = document.createElement("style");
    stilEl.textContent = tokensCss;
    document.head.appendChild(stilEl);

    const vorherTheme = document.documentElement.dataset.theme;
    const vorherGrund = document.documentElement.dataset.grundDunkel;
    document.documentElement.dataset.theme = "dunkel";
    document.documentElement.dataset.grundDunkel = "schwarz";

    // Simulate a 2-page export so both the root `.lb-druck` and cloned page boxes are checked.
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get() {
        return this.classList?.contains("lb-druck") ? A4_HOEHE * 2 : 180;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.classList?.contains("lb-druck")) {
        return { top: 0, bottom: A4_HOEHE * 2, left: 0, right: A4_BREITE, width: A4_BREITE, height: A4_HOEHE * 2, x: 0, y: 0, toJSON: () => ({}) };
      }
      const root = this.closest(".lb-druck");
      const bloecke = root ? [...root.querySelectorAll(".lb-titel, .lb-ueberschrift, .lb-zeile")] : [];
      const idx = bloecke.indexOf(this);
      const top = idx >= 0 ? idx * 140 : 0;
      return { top, bottom: top + 130, left: 0, right: A4_BREITE, width: A4_BREITE, height: 130, x: 0, y: top, toJSON: () => ({}) };
    };

    const geseheneThemes: (string | undefined)[] = [];
    const geseheneTokens: Record<string, string>[] = [];
    toCanvasMock.mockImplementation(async (node: HTMLElement, opts?: { width?: number; height?: number; pixelRatio?: number }) => {
      geseheneThemes.push(node.dataset.theme);
      const cs = getComputedStyle(node);
      geseheneTokens.push({
        ink: cs.getPropertyValue("--ink").trim(),
        muted: cs.getPropertyValue("--muted").trim(),
        sheet: cs.getPropertyValue("--sheet").trim(),
        accent: cs.getPropertyValue("--accent").trim(),
        bad: cs.getPropertyValue("--bad").trim(),
        rule: cs.getPropertyValue("--rule").trim(),
        x1: cs.getPropertyValue("--x1").trim(),
        x3: cs.getPropertyValue("--x3").trim(),
      });
      const c = document.createElement("canvas");
      const ratio = opts?.pixelRatio ?? 2;
      c.width = (opts?.width ?? A4_BREITE) * ratio;
      c.height = (opts?.height ?? A4_HOEHE) * ratio;
      return c;
    });

    try {
      const seiten = await seitenAlsJpeg(erstelleMehrseitenBlatt(), "ausfuehrlich");
      expect(seiten.length).toBeGreaterThanOrEqual(2);
      expect(geseheneThemes.every((t) => t === "hell")).toBe(true);
      for (const tok of geseheneTokens) {
        expect(tok).toEqual({
          ink: "#1a1d23",
          muted: "#5c636e",
          sheet: "#fbfcfc",
          accent: "#4a5d4e",
          bad: "#a3402f",
          rule: "#cdd1d5",
          x1: "#3d5a80",
          x3: "#855715",
        });
      }

      // Also verify light semantic backgrounds used in `ausfuehrlich` mode are re-declared locally.
      const hellBlock = /\[data-theme="hell"\]:not\(:root\)\s*\{([^}]+)\}/.exec(tokensCss)?.[1] ?? "";
      expect(hellBlock).toContain("--farbe-aufgabe-soft:");
      expect(hellBlock).toContain("--farbe-hilfe-soft:");
    } finally {
      stilEl.remove();
      if (vorherTheme === undefined) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = vorherTheme;
      if (vorherGrund === undefined) delete document.documentElement.dataset.grundDunkel;
      else document.documentElement.dataset.grundDunkel = vorherGrund;
    }
  });

  it("keeps custom accent and light ground in light mode (#1037)", async () => {
    const tokensCss = readFileSync(resolve(__dirname, "../../design/tokens.css"), "utf8");
    const stilEl = document.createElement("style");
    stilEl.textContent = tokensCss;
    document.head.appendChild(stilEl);

    const vorherTheme = document.documentElement.dataset.theme;
    const vorherGrund = document.documentElement.dataset.grundHell;
    const vorherAccent = document.documentElement.style.getPropertyValue("--accent");
    document.documentElement.dataset.theme = "hell";
    document.documentElement.dataset.grundHell = "warm";
    document.documentElement.style.setProperty("--accent", "#2f5d8a");

    let gesehenesTheme: string | undefined = "nicht-gesetzt";
    let gesehenerAccent = "";
    let gesehenesSheet = "";
    toCanvasMock.mockImplementation(async (node: HTMLElement, opts?: { width?: number; height?: number; pixelRatio?: number }) => {
      gesehenesTheme = node.dataset.theme;
      const cs = getComputedStyle(node);
      gesehenerAccent = cs.getPropertyValue("--accent").trim();
      gesehenesSheet = cs.getPropertyValue("--sheet").trim();
      const c = document.createElement("canvas");
      const ratio = opts?.pixelRatio ?? 2;
      c.width = (opts?.width ?? A4_BREITE) * ratio;
      c.height = (opts?.height ?? A4_HOEHE) * ratio;
      return c;
    });

    try {
      await seitenAlsJpeg(erstelleMehrseitenBlatt());
      const rootCs = getComputedStyle(document.documentElement);
      expect(gesehenesTheme).toBeUndefined();
      // happy-dom does not inherit custom properties in getComputedStyle(child): verify root keeps them and node sets no override.
      expect(rootCs.getPropertyValue("--accent").trim()).toBe("#2f5d8a");
      expect(rootCs.getPropertyValue("--sheet").trim()).toBe("#fcfaf5");
      expect(gesehenerAccent === "" || gesehenerAccent === "#2f5d8a").toBe(true);
      expect(gesehenesSheet === "" || gesehenesSheet === "#fcfaf5").toBe(true);
    } finally {
      stilEl.remove();
      if (vorherTheme === undefined) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = vorherTheme;
      if (vorherGrund === undefined) delete document.documentElement.dataset.grundHell;
      else document.documentElement.dataset.grundHell = vorherGrund;
      if (vorherAccent) document.documentElement.style.setProperty("--accent", vorherAccent);
      else document.documentElement.style.removeProperty("--accent");
    }
  });
});
