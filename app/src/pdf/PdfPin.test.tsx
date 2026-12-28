// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bereich } from "../../../typen/PdfBereich";
import type { Gliederung, PdfLink } from "../ansichten/pdf-laden";
import { PdfFenster } from "../ansichten/PdfFenster";
import { berechnePinBereich, pinBereichAusAuswahl, pinStreifenGroesse } from "./PdfPin";

const dokument = vi.hoisted(() => ({
  zeichne: vi.fn(async (_seite: number, canvas: HTMLCanvasElement, breite: number, bereich?: Bereich) => {
    const b = bereich?.b ?? 1;
    const h = bereich?.h ?? 1;
    canvas.width = Math.max(1, Math.round(breite * b));
    canvas.height = Math.max(1, Math.round(breite * 1.5 * h));
  }),
  stuecke: vi.fn(async () => []),
  werkzeug: vi.fn(),
  speichere: vi.fn(async () => null),
  beiAenderung: vi.fn(() => () => {}),
  seiteEntfernen: vi.fn(),
  gliederung: vi.fn(async (): Promise<Gliederung[]> => []),
  links: vi.fn(async (): Promise<PdfLink[]> => []),
  abbrechen: vi.fn(),
  schuetzeSeiten: vi.fn(),
  schliesse: vi.fn(),
  seiten: 12,
}));

const pdfCacheUngueltig = vi.hoisted(() => vi.fn());
const pdfSofort = vi.hoisted(() => vi.fn((): unknown => null));
const oeffnePdfGecacht = vi.hoisted(() => vi.fn(async (): Promise<unknown> => Promise.reject(new Error("kein Cache"))));
vi.mock("../ansichten/pdf-laden", () => ({
  ladePdf: vi.fn(async () => dokument),
  pdfCacheUngueltig,
  pdfSofort,
  oeffnePdfGecacht,
}));
vi.mock("../brett/api", () => ({ protokolliere: vi.fn(async () => {}) }));
vi.mock("../api", async (echt) => ({
  ...(await echt<typeof import("../api")>()),
  pdfLesen: async () => new ArrayBuffer(1),
  pdfSchreiben: async () => {},
  pdfVersion: async () => "v1",
  pdfNotizen: async () => [],
}));

let nahe: (eintraege: { target: Element; isIntersecting: boolean }[]) => void;
class Beobachter {
  constructor(rueckruf: typeof nahe) {
    nahe = rueckruf;
  }
  observe() {}
  disconnect() {}
}

let root: Root;
let wurzel: HTMLElement;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("IntersectionObserver", Beobachter);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
  dokument.zeichne.mockClear();
  dokument.werkzeug.mockClear();
  dokument.abbrechen.mockClear();
  dokument.seiten = 12;
});

afterEach(() => {
  if (root) act(() => root.unmount());
  wurzel?.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const blatt = (n: number) => wurzel.querySelector<HTMLElement>(`[data-seite="${n}"]`)!;
const flaeche = () => wurzel.querySelector<HTMLElement>(".pdf-flaeche")!;
const pinKnopf = () => wurzel.querySelector<HTMLButtonElement>("button[aria-label^='Anpinnen:']")!;

function gelegt(hoch = 900) {
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
    return (Number(this.dataset.seite ?? 1) - 1) * hoch;
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(hoch);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(12 * hoch);
}

describe("PdfPin geometry helpers", () => {
  it("ignores accidental tiny clicks", () => {
    expect(berechnePinBereich(0.3, 0.3, 0.305, 0.305)).toBeNull();
  });

  it("turns a mostly vertical drag into a full-width horizontal strip", () => {
    const r = berechnePinBereich(0.1, 0.2, 0.12, 0.32);
    expect(r).not.toBeNull();
    expect(r!.x).toBe(0);
    expect(r!.b).toBe(1);
    expect(r!.y).toBeCloseTo(0.196, 3);
    expect(r!.h).toBeCloseTo(0.128, 3);
  });

  it("expands a thin horizontal swipe to a readable formula line height", () => {
    const r = berechnePinBereich(0.15, 0.4, 0.75, 0.405);
    expect(r).not.toBeNull();
    expect(r!.h).toBeCloseTo(0.045, 5);
    expect(r!.x).toBeLessThan(0.15);
    expect(r!.x + r!.b).toBeGreaterThan(0.75);
  });

  it("pads and clamps a 2D area drag within [0, 1]", () => {
    const r = berechnePinBereich(0.0, 0.0, 0.5, 0.2);
    expect(r).not.toBeNull();
    expect(r!.x).toBe(0);
    expect(r!.y).toBe(0);
    expect(r!.b).toBeCloseTo(0.506, 3);
    expect(r!.h).toBeCloseTo(0.206, 3);
  });

  it("pads a text selection into a readable pinned strip", () => {
    const r = pinBereichAusAuswahl({ x: 0.2, y: 0.5, b: 0.4, h: 0.015 });
    expect(r.h).toBeGreaterThanOrEqual(0.04);
    expect(r.x).toBeLessThan(0.2);
    expect(r.x + r.b).toBeGreaterThan(0.6);
  });

  it("computes positive CSS strip dimensions from page width and aspect ratio", () => {
    expect(pinStreifenGroesse({ x: 0, y: 0.2, b: 1, h: 0.1 }, 600, 1.5)).toEqual({ breite: 600, hoehe: 90 });
  });
});

describe("PdfFenster: Anpinnen (0.8.89, FB3122-PDF-ANPINNEN)", () => {
  async function oeffne(datei = "skript.pdf") {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei={datei} seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
    await act(async () => nahe([1, 2].map((n) => ({ target: blatt(n), isIntersecting: true }))));
  }

  const zeiger = (el: Element, art: string, x: number, y: number) =>
    act(async () => void el.dispatchEvent(new MouseEvent(art, { bubbles: true, button: 0, clientX: x, clientY: y })));

  it("pins a dragged strip above the scrollable PDF, keeps it visible on scroll, jumps back on page click, and unpins cleanly", async () => {
    gelegt(900);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    await oeffne();

    expect(pinKnopf()).not.toBeNull();
    expect(pinKnopf().getAttribute("title")).toBeTruthy();
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("false");

    // Enter pin selection mode
    await act(async () => pinKnopf().click());
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelector(".pdf-pin-hinweis")).not.toBeNull();

    // Drag a formula region on page 2
    const ebene = blatt(2).querySelector(".pdf-pin-ebene")!;
    expect(ebene).not.toBeNull();
    dokument.zeichne.mockClear();
    await zeiger(ebene, "pointerdown", 60, 180);
    await zeiger(ebene, "pointermove", 540, 270);
    expect(blatt(2).querySelector(".pdf-pin-auswahl")).not.toBeNull();
    await zeiger(ebene, "pointerup", 540, 270);

    // Pin mode finishes immediately and the pinned strip renders as sibling above .pdf-flaeche
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("false");
    const streifen = wurzel.querySelector<HTMLElement>(".pdf-pin-streifen")!;
    expect(streifen).not.toBeNull();
    expect(flaeche().contains(streifen)).toBe(false);
    expect(streifen.nextElementSibling).toBe(flaeche());
    expect(streifen.querySelector(".pdf-pin-seite")?.textContent).toBe("S. 2");

    const pinCanvas = streifen.querySelector<HTMLCanvasElement>(".pdf-pin-canvas")!;
    expect(dokument.zeichne).toHaveBeenCalledTimes(1);
    expect(dokument.zeichne.mock.calls[0][0]).toBe(2);
    expect(dokument.zeichne.mock.calls[0][1]).toBe(pinCanvas);
    expect(dokument.zeichne.mock.calls[0][2]).toBe(600);
    expect(dokument.zeichne.mock.calls[0][3]).toEqual(expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }));

    // Scrolling far away keeps the pinned strip mounted without re-rendering the pin canvas
    dokument.zeichne.mockClear();
    await act(async () => {
      flaeche().scrollTop = 7200;
      flaeche().dispatchEvent(new Event("scroll"));
      await new Promise<void>((ok) => requestAnimationFrame(() => ok()));
    });
    await act(async () => nahe([{ target: blatt(1), isIntersecting: false }, { target: blatt(9), isIntersecting: true }]));
    expect(wurzel.querySelector(".pdf-pin-streifen")).toBe(streifen);
    expect(wurzel.querySelector<HTMLInputElement>("input[aria-label='Seite']")!.value).toBe("9");
    // Only page 9 was drawn, not the pin canvas again
    expect(dokument.zeichne).toHaveBeenCalledTimes(1);
    expect(dokument.zeichne.mock.calls[0][0]).toBe(9);

    // Clicking "S. 2" jumps back to the pinned spot on page 2
    const scrollTo = vi.fn();
    flaeche().scrollTo = scrollTo;
    await act(async () => streifen.querySelector<HTMLButtonElement>(".pdf-pin-seite")!.click());
    expect(wurzel.querySelector<HTMLInputElement>("input[aria-label='Seite']")!.value).toBe("2");
    expect(scrollTo).toHaveBeenCalledWith({ top: expect.any(Number) });
    const zielTop = scrollTo.mock.calls[0][0].top as number;
    expect(zielTop).toBeGreaterThan(900);
    expect(zielTop).toBeLessThan(1800);

    // Clicking "Lösen" removes the pinned strip cleanly
    await act(async () => streifen.querySelector<HTMLButtonElement>(".pdf-pin-loesen")!.click());
    expect(wurzel.querySelector(".pdf-pin-streifen")).toBeNull();
  });

  it("cancels pin selection mode on Escape without dropping an existing pin", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    await oeffne();

    // First create a pin
    await act(async () => pinKnopf().click());
    const ebene = blatt(1).querySelector(".pdf-pin-ebene")!;
    await zeiger(ebene, "pointerdown", 60, 180);
    await zeiger(ebene, "pointerup", 540, 270);
    expect(wurzel.querySelector(".pdf-pin-streifen")).not.toBeNull();

    // Enter pin mode again, then cancel via Escape
    await act(async () => pinKnopf().click());
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("true");
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("false");
    expect(wurzel.querySelector(".pdf-pin-hinweis")).toBeNull();
    // Existing pin stays intact
    expect(wurzel.querySelector(".pdf-pin-streifen")).not.toBeNull();
  });

  it("pins an active PDF text selection directly when clicking the pin button", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    await oeffne();

    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const span = document.createElement("span");
    span.textContent = "E = mc^2";
    textLayer.append(span);
    blatt(2).append(textLayer);

    const range = {
      startContainer: span.firstChild!,
      commonAncestorContainer: span,
      getClientRects: () => [{ left: 120, top: 270, right: 360, bottom: 297, width: 240, height: 27 }],
      getBoundingClientRect: () => ({ left: 120, top: 270, right: 360, bottom: 297, width: 240, height: 27 }),
    };
    const removeAllRanges = vi.fn();
    vi.spyOn(document, "getSelection").mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "E = mc^2",
      getRangeAt: () => range,
      removeAllRanges,
    } as unknown as Selection);

    await act(async () => {
      pinKnopf().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      pinKnopf().click();
    });

    expect(pinKnopf().getAttribute("aria-pressed")).toBe("false");
    expect(wurzel.querySelector(".pdf-pin-seite")?.textContent).toBe("S. 2");
    expect(removeAllRanges).toHaveBeenCalled();
  });

  it("clears the pinned strip when switching to another PDF file", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    await oeffne("a.pdf");

    await act(async () => pinKnopf().click());
    const ebene = blatt(1).querySelector(".pdf-pin-ebene")!;
    await zeiger(ebene, "pointerdown", 60, 180);
    await zeiger(ebene, "pointerup", 540, 270);
    expect(wurzel.querySelector(".pdf-pin-streifen")).not.toBeNull();

    await act(async () => root.render(<PdfFenster datei="b.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
    expect(wurzel.querySelector(".pdf-pin-streifen")).toBeNull();
  });

  it("re-renders the pinned strip sharply when zooming after debounce", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
      await oeffne();

      await act(async () => pinKnopf().click());
      const ebene = blatt(1).querySelector(".pdf-pin-ebene")!;
      await zeiger(ebene, "pointerdown", 60, 180);
      await zeiger(ebene, "pointerup", 540, 270);
      expect(wurzel.querySelector(".pdf-pin-streifen")).not.toBeNull();

      dokument.zeichne.mockClear();
      await act(async () => wurzel.querySelector<HTMLElement>("[aria-label='Größer']")!.click());
      // Debounced while zooming
      expect(dokument.zeichne).not.toHaveBeenCalled();
      await act(async () => void vi.advanceTimersByTime(160));
      const pinCalls = dokument.zeichne.mock.calls.filter((c) => c[3] !== undefined);
      expect(pinCalls).toHaveLength(1);
      expect(pinCalls[0][2]).toBe(750);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses design tokens (--bg, --rule, --accent) in light and dark themes", () => {
    const css = readFileSync("src/pdf/pdf-pin.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).toContain("var(--bg)");
    expect(css).toContain("var(--rule)");
    expect(css).toContain("var(--accent)");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\(/);
    expect(css).not.toContain("position: fixed");
  });
});
