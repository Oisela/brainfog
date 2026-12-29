// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bereich } from "../../../typen/PdfBereich";
import type { Gliederung, PdfLink } from "../ansichten/pdf-laden";
import { PdfFenster } from "../ansichten/PdfFenster";
import { Dialog } from "../design/Dialog";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck } from "../feedback/anfrage";
import { FeedbackSymbol } from "../feedback/FeedbackSymbol";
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
  async function oeffne(
    datei = "skript.pdf",
    opts?: {
      neuladen?: number;
      onFehler?: (m: string) => void;
      schreiben?: () => Promise<void>;
      onAusschnitt?: () => void;
    },
  ) {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster
          datei={datei}
          seite={1}
          neuladen={opts?.neuladen}
          lesen={async () => new ArrayBuffer(1)}
          schreiben={opts?.schreiben}
          onAusschnitt={opts?.onAusschnitt}
          onFehler={opts?.onFehler ?? (() => {})}
        />,
      ),
    );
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

    // Enter pin mode again, then cancel via Escape (stopping propagation so parent capture listeners stay open)
    await act(async () => pinKnopf().click());
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("true");
    const danach = vi.fn();
    window.addEventListener("keydown", danach);
    const ev = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => void window.dispatchEvent(ev));
    window.removeEventListener("keydown", danach);
    expect(ev.defaultPrevented).toBe(true);
    expect(danach).not.toHaveBeenCalled();
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("false");
    expect(wurzel.querySelector(".pdf-pin-hinweis")).toBeNull();
    // Existing pin stays intact
    expect(wurzel.querySelector(".pdf-pin-streifen")).not.toBeNull();
  });

  it("lets Escape close an overlying Dialog and ignores modified or fullscreen Escape while pin mode is active", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    const onDialogSchliessen = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);

    const renderMitDialog = (dialogOffen: boolean) =>
      root.render(
        <>
          <PdfFenster datei="skript.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />
          {dialogOffen && (
            <Dialog label="Feedback" onSchliessen={onDialogSchliessen}>
              <button type="button">OK</button>
            </Dialog>
          )}
        </>,
      );

    await act(async () => renderMitDialog(false));
    await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));

    // Activate pin selection mode first (registers PdfFenster capture listener before Dialog mounts)
    await act(async () => pinKnopf().click());
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("true");

    // Open a Dialog on top -> Escape must close the Dialog and keep pin mode untouched
    await act(async () => renderMitDialog(true));
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(onDialogSchliessen).toHaveBeenCalledTimes(1);
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelector(".pdf-pin-hinweis")).not.toBeNull();

    // Unmount dialog again
    await act(async () => renderMitDialog(false));

    // Modified Escape (Alt/Ctrl/Meta/Shift) must not cancel pin mode
    for (const mod of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      await act(async () =>
        void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...mod })),
      );
      expect(pinKnopf().getAttribute("aria-pressed")).toBe("true");
    }

    // Fullscreen Escape must not cancel pin mode
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: wurzel });
    try {
      await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      expect(pinKnopf().getAttribute("aria-pressed")).toBe("true");
    } finally {
      delete (document as unknown as Record<string, unknown>).fullscreenElement;
    }

    // Plain Escape without dialog/fullscreen/modifiers cancels pin mode
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("false");
    expect(wurzel.querySelector(".pdf-pin-hinweis")).toBeNull();
  });

  it("exits active pin mode when behalten enables task framing", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    await oeffne();

    await act(async () => pinKnopf().click());
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelector(".pdf-pin-hinweis")).not.toBeNull();

    await act(async () =>
      root.render(
        <PdfFenster
          datei="skript.pdf"
          seite={1}
          lesen={async () => new ArrayBuffer(1)}
          behalten={{ name: "Aufgabe 1a", onRahmen: () => {} }}
          onFehler={() => {}}
        />,
      ),
    );
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("false");
    expect(wurzel.querySelector(".pdf-pin-hinweis")).toBeNull();
  });

  it("ignores stale selection after aborted pointer press or file switch and turns off active tools on direct pin", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    await oeffne("a.pdf", { schreiben: async () => {}, onAusschnitt: () => {} });
    await act(async () => nahe([1, 2, 12].map((n) => ({ target: blatt(n), isIntersecting: true }))));

    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const span = document.createElement("span");
    span.textContent = "F = ma";
    textLayer.append(span);
    blatt(12).append(textLayer);

    const range = {
      startContainer: span.firstChild!,
      commonAncestorContainer: span,
      getClientRects: () => [{ left: 120, top: 270, right: 360, bottom: 297, width: 240, height: 27 }],
      getBoundingClientRect: () => ({ left: 120, top: 270, right: 360, bottom: 297, width: 240, height: 27 }),
    };
    let aktiveAuswahl: Selection | null = {
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "F = ma",
      getRangeAt: () => range,
      removeAllRanges: vi.fn(),
    } as unknown as Selection;
    vi.spyOn(document, "getSelection").mockImplementation(() => aktiveAuswahl);

    // 1. Aborted pointer press (pointerdown without click), then selection cleared, then keyboard activation (detail === 0)
    await act(async () => {
      pinKnopf().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    });
    aktiveAuswahl = null;
    await act(async () => {
      pinKnopf().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    });
    expect(wurzel.querySelector(".pdf-pin-streifen")).toBeNull();
    expect(pinKnopf().getAttribute("aria-pressed")).toBe("true");
    // Exit pin mode again
    await act(async () => pinKnopf().click());

    // 2. Aborted pointer press on page 12 of a.pdf, then switch to 3-page b.pdf -> stale ref must be cleared
    aktiveAuswahl = {
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "F = ma",
      getRangeAt: () => range,
      removeAllRanges: vi.fn(),
    } as unknown as Selection;
    await act(async () => {
      pinKnopf().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    });
    aktiveAuswahl = null;
    dokument.seiten = 3;
    dokument.zeichne.mockClear();
    await act(async () =>
      root.render(
        <PdfFenster
          datei="b.pdf"
          seite={1}
          lesen={async () => new ArrayBuffer(1)}
          schreiben={async () => {}}
          onAusschnitt={() => {}}
          onFehler={() => {}}
        />,
      ),
    );
    await act(async () => {
      pinKnopf().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    });
    expect(wurzel.querySelector(".pdf-pin-streifen")).toBeNull();
    expect(dokument.zeichne.mock.calls.some((c) => c[0] === 12)).toBe(false);

    // 3. Direct pin from text selection turns off active Stift / Ausschnitt tools
    await act(async () => pinKnopf().click()); // exit pin mode from previous step
    const stiftKnopf = wurzel.querySelector<HTMLButtonElement>("button[aria-label='Stift']")!;
    await act(async () => stiftKnopf.click());
    expect(stiftKnopf.getAttribute("aria-pressed")).toBe("true");

    const textLayerB = document.createElement("div");
    textLayerB.className = "textLayer";
    const spanB = document.createElement("span");
    spanB.textContent = "p = mv";
    textLayerB.append(spanB);
    blatt(2).append(textLayerB);
    const rangeB = {
      startContainer: spanB.firstChild!,
      commonAncestorContainer: spanB,
      getClientRects: () => [{ left: 100, top: 200, right: 300, bottom: 230, width: 200, height: 30 }],
      getBoundingClientRect: () => ({ left: 100, top: 200, right: 300, bottom: 230, width: 200, height: 30 }),
    };
    aktiveAuswahl = {
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "p = mv",
      getRangeAt: () => rangeB,
      removeAllRanges: vi.fn(),
    } as unknown as Selection;
    dokument.werkzeug.mockClear();
    await act(async () => {
      pinKnopf().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      pinKnopf().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    });
    expect(wurzel.querySelector(".pdf-pin-seite")?.textContent).toBe("S. 2");
    expect(stiftKnopf.getAttribute("aria-pressed")).toBe("false");
    expect(dokument.werkzeug).toHaveBeenCalledWith("aus");
  });

  it("drops the pinned strip cleanly without errors when reloading a shorter PDF", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    const onFehler = vi.fn();
    await oeffne("latex.pdf", { neuladen: 0, onFehler });
    await act(async () => nahe([1, 5].map((n) => ({ target: blatt(n), isIntersecting: true }))));

    await act(async () => pinKnopf().click());
    const ebene = blatt(5).querySelector(".pdf-pin-ebene")!;
    await zeiger(ebene, "pointerdown", 60, 180);
    await zeiger(ebene, "pointerup", 540, 270);
    expect(wurzel.querySelector(".pdf-pin-seite")?.textContent).toBe("S. 5");

    // Recompile produces a shorter 3-page PDF
    dokument.seiten = 3;
    dokument.zeichne.mockClear();
    await act(async () =>
      root.render(<PdfFenster datei="latex.pdf" seite={1} neuladen={1} lesen={async () => new ArrayBuffer(1)} onFehler={onFehler} />),
    );
    await act(async () => nahe([1, 2].map((n) => ({ target: blatt(n), isIntersecting: true }))));

    expect(wurzel.querySelector(".pdf-pin-streifen")).toBeNull();
    expect(onFehler).not.toHaveBeenCalled();
    expect(dokument.zeichne.mock.calls.some((c) => c[0] === 5)).toBe(false);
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

  it("re-renders a narrow pinned formula sharply when zooming after debounce, without over-rendering full-width strips", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
      await oeffne();

      // Narrow formula (~50 % of page width) grows visually on zoom and re-renders sharply
      await act(async () => pinKnopf().click());
      const ebene = blatt(1).querySelector(".pdf-pin-ebene")!;
      await zeiger(ebene, "pointerdown", 120, 180);
      await zeiger(ebene, "pointerup", 420, 270);
      expect(wurzel.querySelector(".pdf-pin-streifen")).not.toBeNull();

      dokument.zeichne.mockClear();
      await act(async () => wurzel.querySelector<HTMLElement>("[aria-label='Größer']")!.click());
      // Debounced while zooming
      expect(dokument.zeichne).not.toHaveBeenCalled();
      await act(async () => void vi.advanceTimersByTime(160));
      const pinCalls = dokument.zeichne.mock.calls.filter((c) => c[3] !== undefined);
      expect(pinCalls).toHaveLength(1);
      expect(pinCalls[0][2]).toBe(750);

      // Full-width strip (vertical drag -> b = 1) is fitted to container width (600 px) and skips unnecessary over-rendering on further zoom
      await act(async () => pinKnopf().click());
      const ebene2 = blatt(1).querySelector(".pdf-pin-ebene")!;
      await zeiger(ebene2, "pointerdown", 120, 180);
      await zeiger(ebene2, "pointerup", 130, 270);
      dokument.zeichne.mockClear();
      await act(async () => wurzel.querySelector<HTMLElement>("[aria-label='Größer']")!.click());
      await act(async () => void vi.advanceTimersByTime(160));
      expect(dokument.zeichne.mock.calls.filter((c) => c[3] !== undefined)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses design tokens, bounds height relative to the PDF container, and avoids title= tooltips in PdfPin", () => {
    const css = readFileSync("src/pdf/pdf-pin.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const tsx = readFileSync("src/pdf/PdfPin.tsx", "utf8");
    expect(css).toContain("var(--paper)");
    expect(css).toContain("var(--rule)");
    expect(css).toContain("var(--accent)");
    expect(css).toContain("max-height: min(28vh, 38%)");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\(/);
    expect(css).not.toContain("position: fixed");
    expect(tsx).not.toContain("title=");
  });

  describe("Anpinnen im Text-Auswahl-Menü (0.8.90, FB3387-PDF-ANPINNEN)", () => {
    beforeEach(() => {
      setzeAnfragenZurueck();
      hoereFeedbackAnfragen(() => {});
    });

    async function oeffneMitAuswahlMenue(opts?: { schreiben?: () => Promise<void>; gliederung?: Gliederung[] }) {
      if (opts?.gliederung) dokument.gliederung.mockResolvedValueOnce(opts.gliederung);
      wurzel = document.createElement("div");
      document.body.append(wurzel);
      root = createRoot(wurzel);
      await act(async () =>
        root.render(
          <>
            <PdfFenster
              datei="skript.pdf"
              seite={1}
              lesen={async () => new ArrayBuffer(1)}
              schreiben={opts?.schreiben}
              onFehler={() => {}}
            />
            <FeedbackSymbol />
          </>,
        ),
      );
      await act(async () => nahe([1, 2].map((n) => ({ target: blatt(n), isIntersecting: true }))));
    }

    function markiereImBlatt(seite: number, text: string) {
      const textLayer = document.createElement("div");
      textLayer.className = "textLayer";
      const span = document.createElement("span");
      span.textContent = text;
      textLayer.append(span);
      blatt(seite).append(textLayer);

      const range = {
        startContainer: span.firstChild!,
        commonAncestorContainer: span,
        intersectsNode: () => false,
        getClientRects: () => [{ left: 120, top: 270, right: 360, bottom: 297, width: 240, height: 27 }],
        getBoundingClientRect: () => ({ left: 120, top: 270, right: 360, bottom: 297, width: 240, height: 27 }),
      };
      const removeAllRanges = vi.fn();
      const sel = {
        isCollapsed: false,
        rangeCount: 1,
        toString: () => text,
        getRangeAt: () => range,
        removeAllRanges,
      } as unknown as Selection;
      return { span, sel, removeAllRanges };
    }

    it("pins selected text directly from the floating selection toolbar (both read-only and writable PDFs) and closes the menu", async () => {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
      await oeffneMitAuswahlMenue();

      const { sel, removeAllRanges } = markiereImBlatt(2, "E = mc^2");
      vi.spyOn(document, "getSelection").mockReturnValue(sel);
      await act(async () => void document.dispatchEvent(new Event("selectionchange")));

      const menue = wurzel.querySelector<HTMLElement>(".feedback-auswahl");
      expect(menue).not.toBeNull();
      const pinButton = menue!.querySelector<HTMLButtonElement>('button[aria-label="Anpinnen"]')!;
      expect(pinButton).not.toBeNull();

      dokument.zeichne.mockClear();
      await act(async () => pinButton.click());

      expect(wurzel.querySelector(".feedback-auswahl")).toBeNull();
      expect(removeAllRanges).toHaveBeenCalled();
      const streifen = wurzel.querySelector<HTMLElement>(".pdf-pin-streifen")!;
      expect(streifen).not.toBeNull();
      expect(streifen.nextElementSibling).toBe(flaeche());
      expect(streifen.querySelector(".pdf-pin-seite")?.textContent).toBe("S. 2");
      expect(dokument.zeichne).toHaveBeenCalledWith(2, streifen.querySelector(".pdf-pin-canvas"), 600, expect.any(Object), 1);
    });

    it("turns off active pen tool and pins even if the DOM selection cleared right before click", async () => {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
      await oeffneMitAuswahlMenue({ schreiben: async () => {} });

      const stiftKnopf = wurzel.querySelector<HTMLButtonElement>('button[aria-label="Stift"]')!;
      await act(async () => stiftKnopf.click());
      expect(stiftKnopf.getAttribute("aria-pressed")).toBe("true");

      const { sel } = markiereImBlatt(2, "p = mv");
      let aktuelleSel: Selection | null = sel;
      vi.spyOn(document, "getSelection").mockImplementation(() => aktuelleSel);
      await act(async () => void document.dispatchEvent(new Event("selectionchange")));

      const pinButton = wurzel.querySelector<HTMLButtonElement>('.feedback-auswahl button[aria-label="Anpinnen"]')!;
      expect(pinButton).not.toBeNull();

      // Simulate touch browser clearing selection before click fires
      aktuelleSel = null;
      dokument.werkzeug.mockClear();
      await act(async () => pinButton.click());

      expect(wurzel.querySelector(".feedback-auswahl")).toBeNull();
      expect(wurzel.querySelector(".pdf-pin-seite")?.textContent).toBe("S. 2");
      expect(stiftKnopf.getAttribute("aria-pressed")).toBe("false");
      expect(dokument.werkzeug).toHaveBeenCalledWith("aus");
    });

    it("does not show Anpinnen when selecting text outside PDF pages (e.g. table of contents)", async () => {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
      await oeffneMitAuswahlMenue({ gliederung: [{ titel: "Kapitel 1: Mechanik", seite: 1, unter: [] }] });

      await act(async () => wurzel.querySelector<HTMLButtonElement>('button[aria-label="Inhaltsverzeichnis"]')!.click());
      const eintrag = wurzel.querySelector<HTMLElement>(".pdf-inhalt button")!;
      const range = {
        startContainer: eintrag.firstChild!,
        commonAncestorContainer: eintrag,
        intersectsNode: () => false,
        getClientRects: () => [{ left: 20, top: 40, right: 160, bottom: 60, width: 140, height: 20 }],
        getBoundingClientRect: () => ({ left: 20, top: 40, right: 160, bottom: 60, width: 140, height: 20 }),
      };
      vi.spyOn(document, "getSelection").mockReturnValue({
        isCollapsed: false,
        rangeCount: 1,
        toString: () => "Kapitel 1: Mechanik",
        getRangeAt: () => range,
        removeAllRanges: vi.fn(),
      } as unknown as Selection);
      await act(async () => void document.dispatchEvent(new Event("selectionchange")));

      expect(wurzel.querySelector(".feedback-auswahl")).not.toBeNull();
      expect(wurzel.querySelector('.feedback-auswahl button[aria-label="Anpinnen"]')).toBeNull();
    });
  });
});
