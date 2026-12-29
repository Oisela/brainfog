// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appZustand } from "../buehne/zustand";
import { allesSpeichern } from "./notiz-offen";
import type { Gliederung, PdfGezeichnet, PdfLink } from "./pdf-laden";
import { PdfFenster, radZoom, type PdfAusschnitt } from "./PdfFenster";
import type { TextStueck } from "./pdf-markierung";

const aenderungHoerer = vi.hoisted(() => new Set<() => void>());
const dokument = vi.hoisted(() => ({
  zeichne: vi.fn(async (_seite: number, canvas: HTMLCanvasElement, breite: number) => {
    canvas.width = breite;
    canvas.height = breite * 1.5;
  }),
  stuecke: vi.fn(async (): Promise<TextStueck[]> => []),
  werkzeug: vi.fn(),
  speichere: vi.fn(async () => null as { daten: Uint8Array; gezeichnet: PdfGezeichnet[]; gescheitert?: () => void } | null),
  legeAuf: vi.fn(async (_daten: ArrayBuffer) => new Uint8Array()),
  beiAenderung: vi.fn((fn: () => void) => {
    aenderungHoerer.add(fn);
    return () => void aenderungHoerer.delete(fn);
  }),
  seiteEntfernen: vi.fn(),
  gliederung: vi.fn(async (): Promise<Gliederung[]> => []),
  links: vi.fn(async (_seite: number): Promise<PdfLink[]> => []),
  schliesse: vi.fn(),
  seiten: 24,
}));
const pdfCacheUngueltig = vi.hoisted(() => vi.fn());
// Without a cached document (the default) the viewer reads the file itself through `ladePdf`.
const pdfSofort = vi.hoisted(() => vi.fn((): unknown => null));
const oeffnePdfGecacht = vi.hoisted(() => vi.fn(async (_opts?: unknown): Promise<unknown> => Promise.reject(new Error("kein Cache"))));
vi.mock("./pdf-laden", () => ({ ladePdf: vi.fn(async () => dokument), pdfCacheUngueltig, pdfSofort, oeffnePdfGecacht }));
const protokolliere = vi.hoisted(() => vi.fn(async (_e: Record<string, unknown>) => {}));
vi.mock("../brett/api", () => ({ protokolliere }));
// Read by its quelle (no `lesen`): the bytes and the notes come from the core.
vi.mock("../api", async (echt) => ({
  ...(await echt<typeof import("../api")>()),
  pdfLesen: async () => new ArrayBuffer(1),
  pdfSchreiben: async () => {},
  // WebCrypto answers from another thread, later than `act` waits; the real hash is tested in api.test.ts.
  pdfVersion: async (daten: ArrayBuffer | Uint8Array) => `v${new Uint8Array(daten instanceof ArrayBuffer ? daten : daten.buffer).join(",")}`,
  pdfNotizen: async () => [{ notiz: "N1", seite: 2, x: 0.5, y: 0.5, text: "Wichtig", wer: "tutor" }],
}));

// happy-dom lays nothing out: the panel is 600 px wide, and the test says which pages come near.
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
  dokument.speichere.mockReset();
  dokument.speichere.mockResolvedValue(null);
  dokument.legeAuf.mockClear();
  aenderungHoerer.clear();
  dokument.beiAenderung.mockClear();
  dokument.seiteEntfernen.mockClear();
  dokument.links.mockReset();
  dokument.links.mockResolvedValue([]);
  dokument.schliesse.mockClear();
  dokument.seiten = 24;
  pdfCacheUngueltig.mockClear();
  protokolliere.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// The stand of `new ArrayBuffer(1)`, what most tests read (`pdfVersion` stand-in above).
const STAND_NULL = "v0";

const blatt = (n: number) => wurzel.querySelector(`[data-seite="${n}"]`)!;

describe("PdfFenster: every page below the other (0.6, T2)", () => {
  it("stands all pages one below the other and draws those that come near", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="lang.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
    expect(wurzel.querySelectorAll(".pdf-blatt")).toHaveLength(24);

    await act(async () => nahe([1, 2].map((n) => ({ target: blatt(n), isIntersecting: true }))));
    expect(dokument.zeichne.mock.calls.map((c) => c[0])).toEqual([1, 2]);
    // The others keep the first page's shape until they are drawn.
    expect((blatt(24) as HTMLElement).style.height).toBe("900px");

    await act(async () => nahe([{ target: blatt(1), isIntersecting: false }, { target: blatt(24), isIntersecting: true }]));
    expect(dokument.zeichne).toHaveBeenLastCalledWith(24, blatt(24).querySelector("canvas"), 600);
    // A page out of sight gives its memory back.
    expect(blatt(1).querySelector("canvas")!.width).toBe(0);

    const flaeche = wurzel.querySelector(".pdf-flaeche") as HTMLElement;
    const scrollTo = vi.fn();
    flaeche.scrollTo = scrollTo;
    await act(async () => (wurzel.querySelector("[aria-label='Nächste Seite']") as HTMLElement).click());
    expect(scrollTo).toHaveBeenCalledWith({ top: (blatt(2) as HTMLElement).offsetTop });
  });

  it("PZ1: touchpad pinch and Ctrl/Cmd+wheel zoom smoothly within bounds, plain wheel does not", async () => {
    // Small touchpad pinch deltas zoom smoothly without needing a 100px notch threshold.
    expect(Math.round(radZoom(100, -10))).toBe(111);
    expect(Math.round(radZoom(100, 10))).toBe(90);
    // A full mouse wheel notch is capped at 1.25x (matches the 25 % button step from 100 %).
    expect(radZoom(100, -100)).toBeCloseTo(125, 5);
    expect(radZoom(125, 100)).toBeCloseTo(100, 5);
    expect(radZoom(100, 0)).toBe(100);
    expect(radZoom(50, 100)).toBe(50);
    expect(radZoom(300, -100)).toBe(300);

    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="lang.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
    const rad = (mods: { ctrlKey?: boolean; metaKey?: boolean }, deltaY: number) => {
      const e = new WheelEvent("wheel", { deltaY, cancelable: true, bubbles: true });
      // happy-dom's WheelEvent drops modifier keys from its init.
      Object.defineProperty(e, "ctrlKey", { value: Boolean(mods.ctrlKey) });
      Object.defineProperty(e, "metaKey", { value: Boolean(mods.metaKey) });
      act(() => void flaeche().dispatchEvent(e));
      return e;
    };
    const zoomWert = () => wurzel.querySelector(".pdf-zoom-wert")?.textContent;

    // Plain wheel scrolls normally and leaves zoom untouched.
    expect(rad({}, -100).defaultPrevented).toBe(false);
    expect(zoomWert()).toBe("100 %");

    // Touchpad pinch-in (small negative deltaY with ctrlKey) zooms in immediately.
    expect(rad({ ctrlKey: true }, -10).defaultPrevented).toBe(true);
    expect(zoomWert()).toBe("111 %");

    // Touchpad pinch-out (small positive deltaY with ctrlKey) zooms back out smoothly.
    expect(rad({ ctrlKey: true }, 10).defaultPrevented).toBe(true);
    expect(zoomWert()).toBe("100 %");

    // Cmd+wheel (macOS) zooms as well and prevents WebView zoom.
    expect(rad({ metaKey: true }, -100).defaultPrevented).toBe(true);
    expect(zoomWert()).toBe("125 %");

    // Bounds are respected in both directions.
    for (let i = 0; i < 20; i++) rad({ ctrlKey: true }, -100);
    expect(zoomWert()).toBe("300 %");
    for (let i = 0; i < 20; i++) rad({ ctrlKey: true }, 100);
    expect(zoomWert()).toBe("50 %");
  });

  it("debounces canvas redraws during rapid pinch/wheel zoom so pages do not flash white", async () => {
    vi.useFakeTimers();
    try {
      wurzel = document.createElement("div");
      document.body.append(wurzel);
      root = createRoot(wurzel);
      await act(async () => root.render(<PdfFenster datei="lang.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
      await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));
      expect(dokument.zeichne).toHaveBeenCalledTimes(1);
      dokument.zeichne.mockClear();

      const rad = (deltaY: number) => {
        const e = new WheelEvent("wheel", { deltaY, cancelable: true, bubbles: true });
        Object.defineProperty(e, "ctrlKey", { value: true });
        act(() => void flaeche().dispatchEvent(e));
      };

      // Rapid touchpad pinch events update the page box immediately without clearing/redrawing the canvas yet.
      rad(-10);
      await act(async () => void vi.advanceTimersByTime(50));
      rad(-10);
      await act(async () => void vi.advanceTimersByTime(50));
      rad(-10);
      expect(dokument.zeichne).not.toHaveBeenCalled();

      // Once pinching settles, the page is redrawn sharply a single time at the final width.
      await act(async () => void vi.advanceTimersByTime(150));
      expect(dokument.zeichne).toHaveBeenCalledTimes(1);
      expect(dokument.zeichne.mock.calls[0][0]).toBe(1);
      expect(dokument.zeichne.mock.calls[0][2]).toBeCloseTo(600 * Math.exp(0.3), 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a page readable on a wide panel instead of stretching it across", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="lang.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
    await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));
    expect(dokument.zeichne).toHaveBeenLastCalledWith(1, blatt(1).querySelector("canvas"), 900);
    expect((blatt(1) as HTMLElement).style.width).toBe("900px");
  });

  // happy-dom lays nothing out: page n stands at (n - 1) × 1000 px, the panel shows 600 px of it.
  function gelegt(hoch = 1000) {
    const ab = (el: HTMLElement) => (Number(el.dataset.seite ?? 1) - 1) * hoch;
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return ab(this);
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(hoch);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(24 * hoch);
  }
  const flaeche = () => wurzel.querySelector<HTMLElement>(".pdf-flaeche")!;
  const nummer = () => wurzel.querySelector<HTMLInputElement>("input[aria-label='Seite']")!.value;
  const naechsterRahmen = () =>
    act(async () => {
      await new Promise<void>((ok) => requestAnimationFrame(() => ok()));
    });
  const scrolle = async (top: number) => {
    await act(async () => {
      flaeche().scrollTop = top;
      flaeche().dispatchEvent(new Event("scroll"));
    });
    await naechsterRahmen();
  };

  it("shows the page being read as he scrolls, and the last one at the very bottom (F35)", async () => {
    gelegt();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="lang.pdf" seite={3} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
    // It comes up at its page.
    expect(flaeche().scrollTop).toBe(2000);
    expect(nummer()).toBe("3");
    // The page across the middle of the panel is the one being read.
    await scrolle(4300);
    expect(nummer()).toBe("5");
    await scrolle(4800);
    expect(nummer()).toBe("6");
    await scrolle(23400);
    expect(nummer()).toBe("24");
  });

  it("never jumps by itself: the same jump again leaves him where he scrolled, a new one takes him (F36, F44)", async () => {
    gelegt();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    const fenster = (sprung: { seite: number; nr: number }) => <PdfFenster datei="lang.pdf" seite={3} sprung={sprung} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />;
    await act(async () => root.render(fenster({ seite: 3, nr: 1 })));
    const scrollTo = vi.fn();
    flaeche().scrollTo = scrollTo;
    await scrolle(9000);
    expect(nummer()).toBe("10");
    // The sidebar renders anew when a tile is laid beside it: the same jump as a new object.
    await act(async () => root.render(fenster({ seite: 3, nr: 1 })));
    expect(nummer()).toBe("10");
    expect(scrollTo).not.toHaveBeenCalled();
    // A zoom keeps him on his page as well.
    await act(async () => wurzel.querySelector<HTMLElement>("[aria-label='Größer']")!.click());
    expect(flaeche().scrollTop).toBe(9000);
    expect(nummer()).toBe("10");
    await act(async () => root.render(fenster({ seite: 3, nr: 2 })));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 2000 });
    expect(nummer()).toBe("3");
  });

  it("reads the file again on `neuladen` and keeps page, place and zoom, also with a jump (WBC1)", async () => {
    gelegt();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    const lesen = vi.fn(async () => new ArrayBuffer(1));
    const fenster = (neuladen: number) => <PdfFenster datei="lang.pdf" seite={1} sprung={{ seite: 3, nr: 1 }} lesen={lesen} neuladen={neuladen} onFehler={() => {}} />;
    await act(async () => root.render(fenster(0)));
    await act(async () => wurzel.querySelector<HTMLElement>("[aria-label='Größer']")!.click());
    const zoom = wurzel.querySelector<HTMLElement>(".pdf-blatt")!.style.width;
    await scrolle(9300);
    expect(nummer()).toBe("10");
    await act(async () => root.render(fenster(1)));
    expect(lesen).toHaveBeenCalledTimes(2);
    expect(nummer()).toBe("10");
    expect(flaeche().scrollTop).toBe(9300);
    expect(wurzel.querySelector<HTMLElement>(".pdf-blatt")!.style.width).toBe(zoom);
    // A shorter file ends at its last page.
    dokument.seiten = 4;
    await act(async () => root.render(fenster(2)));
    expect(nummer()).toBe("4");
    expect(flaeche().scrollTop).toBe(3000);
  });

  it("reads the page most of which is in view: a small page he went to stays his, also at the end (Prüfer, Muss 1)", async () => {
    // Pages 250 px high, 600 px of view: two and a half pages at once.
    gelegt(250);
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="folien.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
    // Scrolling as far as the panel can, like a browser.
    flaeche().scrollTo = ((z: { top: number }) => {
      flaeche().scrollTop = Math.min(z.top, 24 * 250 - 600);
      flaeche().dispatchEvent(new Event("scroll"));
    }) as typeof Element.prototype.scrollTo;
    const tippe = (n: string) =>
      act(async () => {
        const feld = wurzel.querySelector<HTMLInputElement>("input[aria-label='Seite']")!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, n);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
    await tippe("10");
    expect(nummer()).toBe("10");
    expect(appZustand().pdf).toEqual({ datei: "folien.pdf", seite: 10 });
    // At the end the last pages are all in view: the one he went to is read.
    await tippe("23");
    expect(nummer()).toBe("23");
    await tippe("24");
    expect(nummer()).toBe("24");
    // Scrolled by hand, the page with most in view: 2300 to 2900 shows 200 of page 10, 250 of page 11.
    await scrolle(2300);
    expect(nummer()).toBe("11");
  });

  it("draws notes and the frame on every page in view, not only the one being read (Prüfer, Soll 2)", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    const abgabe = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    // Read by its quelle: the tutor's note lies on page 2.
    await act(async () => root.render(<PdfFenster datei="Skript.pdf" seite={1} onFehler={() => {}} onAusschnitt={abgabe} />));
    await act(async () => nahe([1, 2].map((n) => ({ target: blatt(n), isIntersecting: true }))));
    expect(nummer()).toBe("1");
    expect(blatt(2).querySelector(".pdf-notiz-marke")!.textContent).toBe("Notiz vom Tutor");
    // A frame on page 2 while page 1 is the one being read.
    await act(async () => wurzel.querySelector<HTMLElement>("[aria-label^='Ausschnitt:']")!.click());
    const schnitt = blatt(2).querySelector(".pdf-schnitt")!;
    const zeiger = (art: string, x: number, y: number) => act(async () => void schnitt.dispatchEvent(new MouseEvent(art, { bubbles: true, button: 0, clientX: x, clientY: y })));
    await zeiger("pointerdown", 60, 90);
    await zeiger("pointerup", 300, 450);
    expect(blatt(1).querySelector(".pdf-auswahl")).toBeNull();
    await act(async () => blatt(2).querySelector<HTMLElement>(".pdf-auswahl")!.click());
    expect(abgabe).toHaveBeenCalledWith(expect.objectContaining({ seite: 2, bereich: { x: 0.1, y: 0.1, b: 0.4, h: 0.4 } }), null);
  });

  it("hands a frame over by a click when it is kept for an exam task (FX3)", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    const onRahmen = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="Skript.pdf" seite={1} onFehler={() => {}} behalten={{ name: "als Aufgabe 2 speichern", onRahmen }} />));
    await act(async () => nahe([1, 2].map((n) => ({ target: blatt(n), isIntersecting: true }))));
    // The tool is on without a click: a part was picked for the frame.
    const schnitt = blatt(2).querySelector(".pdf-schnitt")!;
    const zeiger = (art: string, x: number, y: number) => act(async () => void schnitt.dispatchEvent(new MouseEvent(art, { bubbles: true, button: 0, clientX: x, clientY: y })));
    await zeiger("pointerdown", 60, 90);
    await zeiger("pointerup", 300, 450);
    const rahmen = blatt(2).querySelector<HTMLElement>(".pdf-auswahl")!;
    expect(rahmen.textContent).toBe("als Aufgabe 2 speichern");
    await act(async () => rahmen.click());
    expect(onRahmen).toHaveBeenCalledWith(2, { x: 0.1, y: 0.1, b: 0.4, h: 0.4 });
    expect(wurzel.querySelector(".pdf-auswahl")).toBeNull();
  });

  it("keeps a note begun on a page while he scrolls away from it (Prüfer, Runde 2, Kann 2)", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="Skript.pdf" seite={1} onFehler={() => {}} />));
    await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));
    await act(async () => wurzel.querySelector<HTMLElement>("[aria-label^='Notiz']")!.click());
    await act(async () => blatt(1).querySelector<HTMLElement>(".pdf-notiz-flaeche")!.click());
    const feld = blatt(1).querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Warum?");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Page 1 goes out of view and page 7 comes, while he reads on: the note waits.
    gelegt();
    await act(async () => nahe([{ target: blatt(1), isIntersecting: false }, { target: blatt(7), isIntersecting: true }]));
    await act(async () => {
      (wurzel.querySelector(".pdf-flaeche") as HTMLElement).scrollTop = 6000;
      wurzel.querySelector(".pdf-flaeche")!.dispatchEvent(new Event("scroll"));
      await new Promise<void>((ok) => requestAnimationFrame(() => ok()));
    });
    expect(nummer()).toBe("7");
    expect(blatt(1).querySelector("textarea")!.value).toBe("Warum?");
    // Cancelled, the page goes as any other out of view.
    await act(async () => blatt(1).querySelector<HTMLElement>("form button[type='button']")!.click());
    expect(blatt(1).querySelector(".pdf-auflage")).toBeNull();
  });

  it("draws the pages of a new file anew, also without a new mount (Prüfer, Kann 3)", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    const fenster = (datei: string) => <PdfFenster datei={datei} seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />;
    await act(async () => root.render(fenster("a.pdf")));
    await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));
    expect(dokument.zeichne).toHaveBeenCalledTimes(1);
    await act(async () => root.render(fenster("b.pdf")));
    await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));
    expect(dokument.zeichne).toHaveBeenCalledTimes(2);
  });

  it("lists the PDF's outline, folds it open and jumps to an entry (F45)", async () => {
    gelegt();
    dokument.gliederung.mockResolvedValueOnce([
      { titel: "1 Einleitung", seite: 3, unter: [{ titel: "1.1 Motivation", seite: 5, unter: [] }] },
      { titel: "2 Störungstheorie", seite: 8, unter: [] },
    ]);
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="lang.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
    const scrollTo = vi.fn();
    flaeche().scrollTo = scrollTo;
    await act(async () => wurzel.querySelector<HTMLElement>("[aria-label='Inhaltsverzeichnis']")!.click());
    const eintrag = (t: string) => [...wurzel.querySelectorAll<HTMLElement>(".pdf-inhalt button")].find((b) => b.textContent === t)!;
    expect(eintrag("1.1 Motivation").closest("details")!.querySelector("summary")!.textContent).toBe("1 Einleitung");
    await act(async () => eintrag("2 Störungstheorie").click());
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 7000 });
    expect(nummer()).toBe("8");
  });

  it("offers no outline where the PDF has none", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="lang.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
    expect(wurzel.querySelector("[aria-label='Inhaltsverzeichnis']")).toBeNull();
  });
});

describe("PdfFenster Ausschnitt (0.6, A8)", () => {
  const zeiger = (el: Element, art: string, x: number, y: number) =>
    act(async () => void el.dispatchEvent(new MouseEvent(art, { bubbles: true, button: 0, clientX: x, clientY: y })));

  async function oeffne(onAusschnitt?: (s: PdfAusschnitt, p: { x: number; y: number } | null) => void) {
    // happy-dom lays nothing out: the page is 600 x 900 px at the top left.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 900 } as DOMRect);
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="a.pdf" seite={7} schreiben={async () => {}} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} onAusschnitt={onAusschnitt} />));
    // Page 7 drawn: the cut-out takes its shape.
    await act(async () => nahe([{ target: blatt(7), isIntersecting: true }]));
  }
  const knopf = () => wurzel.querySelector<HTMLButtonElement>("[aria-label^='Ausschnitt:']") ?? undefined;

  it("offers it only to whoever takes the place", async () => {
    await oeffne();
    expect(knopf()).toBeUndefined();
  });

  it("frames a place and hands it over with its text, by drag or by click", async () => {
    const abgabe = vi.fn();
    await oeffne(abgabe);
    await act(async () => (wurzel.querySelector("[aria-label='Stift']") as HTMLElement).click());
    await act(async () => knopf()!.click());
    // The pen of the PDF lets go: both would take the pointer on the page.
    expect(dokument.werkzeug).toHaveBeenLastCalledWith("aus");
    expect(knopf()!.getAttribute("aria-pressed")).toBe("true");

    const schnitt = () => wurzel.querySelector(".pdf-schnitt")!;
    // A slip of the hand frames nothing.
    await zeiger(schnitt(), "pointerdown", 60, 90);
    await zeiger(schnitt(), "pointerup", 63, 93);
    expect(wurzel.querySelector(".pdf-auswahl")).toBeNull();

    await zeiger(schnitt(), "pointerdown", 360, 450);
    await zeiger(schnitt(), "pointermove", 200, 300);
    await zeiger(schnitt(), "pointerup", 60, 180);
    const rahmen = () => wurzel.querySelector<HTMLElement>(".pdf-auswahl")!;
    expect(rahmen().style.left).toBe("10%");
    expect(rahmen().style.height).toBe("30%");

    dokument.stuecke.mockResolvedValueOnce([
      { str: "drin", x: 0.2, y: 0.3, b: 0.1, h: 0.02 },
      { str: "draussen", x: 0.7, y: 0.3, b: 0.1, h: 0.02 },
    ]);
    // Dragged out: where he let go goes along.
    await zeiger(rahmen(), "pointerdown", 100, 200);
    await zeiger(rahmen(), "pointermove", 900, 400);
    expect(wurzel.querySelector(".pdf-getragen")).not.toBeNull();
    // The click a browser sends after the drag is the drag's own.
    await act(async () => {
      rahmen().dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 900, clientY: 400 }));
      rahmen().click();
    });
    expect(abgabe).toHaveBeenCalledTimes(1);
    expect(abgabe).toHaveBeenCalledWith({ seite: 7, bereich: { x: 0.1, y: 0.2, b: 0.5, h: 0.3 }, text: "drin", format: 1.5 }, { x: 900, y: 400 });
    // Handed over, the frame and the tool are gone.
    expect(wurzel.querySelector(".pdf-auswahl")).toBeNull();
    expect(knopf()!.getAttribute("aria-pressed")).toBe("false");

    // A click alone (or Enter on the frame) hands it over without a place.
    await act(async () => knopf()!.click());
    await zeiger(schnitt(), "pointerdown", 0, 0);
    await zeiger(schnitt(), "pointerup", 300, 450);
    await act(async () => rahmen().click());
    expect(abgabe).toHaveBeenLastCalledWith({ seite: 7, bereich: { x: 0, y: 0, b: 0.5, h: 0.5 }, text: "", format: 1.5 }, null);
  });
});

describe("PdfFenster Textabsatz ziehen (0.7, I5)", () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

  function markiere(seite: number, text: string, boxen: DOMRect[]) {
    const b = blatt(seite);
    let layer = b.querySelector<HTMLElement>(".textLayer");
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "textLayer";
      b.append(layer);
    }
    const span = document.createElement("span");
    span.textContent = text;
    layer.replaceChildren(span);
    const range = document.createRange();
    range.selectNodeContents(span);
    range.getClientRects = () => boxen as unknown as DOMRectList;
    range.getBoundingClientRect = () => boxen[0] ?? rect(0, 0, 0, 0);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    return span;
  }

  async function oeffne(onAusschnitt?: (s: PdfAusschnitt, p: { x: number; y: number } | null) => void) {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(rect(0, 0, 600, 900));
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(<PdfFenster datei="a.pdf" seite={7} schreiben={async () => {}} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} onAusschnitt={onAusschnitt} />),
    );
    await act(async () => nahe([{ target: blatt(7), isIntersecting: true }]));
  }

  const zeiger = (el: Element, art: string, x: number, y: number) =>
    act(async () => void el.dispatchEvent(new MouseEvent(art, { bubbles: true, button: 0, clientX: x, clientY: y })));

  it("shows a handle for a selected text paragraph and hands it over by drag or click", async () => {
    const abgabe = vi.fn();
    await oeffne(abgabe);
    await act(async () => {
      markiere(7, "Gaußsches Gesetz:\nFluss durch geschlossene Fläche", [rect(60, 180, 300, 20), rect(60, 210, 240, 25)]);
    });
    const griff = () => wurzel.querySelector<HTMLButtonElement>(".pdf-text-griff");
    expect(griff()).not.toBeNull();
    expect(griff()!.style.left).toBe("10%");
    expect(griff()!.style.top).toBe("20%");

    // Dragged onto the board: drop coordinates go along.
    await zeiger(griff()!, "pointerdown", 80, 190);
    await zeiger(griff()!, "pointermove", 920, 410);
    expect(wurzel.querySelector(".pdf-getragen")).not.toBeNull();
    await act(async () => {
      griff()!.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 920, clientY: 410 }));
      griff()!.click();
    });
    expect(abgabe).toHaveBeenCalledTimes(1);
    const [stelle, punkt] = abgabe.mock.calls[0];
    expect(stelle.seite).toBe(7);
    expect(stelle.text).toBe("Gaußsches Gesetz: Fluss durch geschlossene Fläche");
    expect(stelle.format).toBe(1.5);
    expect(stelle.bereich.x).toBeCloseTo(0.1);
    expect(stelle.bereich.y).toBeCloseTo(0.2);
    expect(stelle.bereich.b).toBeCloseTo(0.5);
    expect(stelle.bereich.h).toBeCloseTo(55 / 900);
    expect(punkt).toEqual({ x: 920, y: 410 });
    expect(griff()).toBeNull();

    // A click alone lays it without a point (middle of the board).
    await act(async () => {
      markiere(7, "Divergenz", [rect(120, 270, 180, 90)]);
    });
    await act(async () => griff()!.click());
    expect(abgabe).toHaveBeenCalledTimes(2);
    expect(abgabe).toHaveBeenLastCalledWith(
      { seite: 7, bereich: { x: 0.2, y: 0.3, b: 0.3, h: expect.closeTo(0.1) }, text: "Divergenz", format: 1.5 },
      null,
    );
  });

  it("offers no text-drag handle without onAusschnitt or while another PDF tool is active", async () => {
    await oeffne();
    await act(async () => {
      markiere(7, "Nur lesen", [rect(60, 90, 240, 45)]);
    });
    expect(wurzel.querySelector(".pdf-text-griff")).toBeNull();

    act(() => root.unmount());
    wurzel.remove();
    await oeffne(vi.fn());
    await act(async () => (wurzel.querySelector("[aria-label='Stift']") as HTMLElement).click());
    await act(async () => {
      markiere(7, "Mit Stift", [rect(60, 90, 240, 45)]);
    });
    expect(wurzel.querySelector(".pdf-text-griff")).toBeNull();
  });
});

describe("PdfFenster annotations", () => {
  it("exposes Textmarker and Stift switches and toggles the active tool", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster
          datei="a.pdf"
          seite={1}
          lesen={async () => new ArrayBuffer(1)}
          schreiben={async () => {}}
          onFehler={() => {}}
        />,
      ),
    );

    const marker = wurzel.querySelector("[aria-label='Textmarker']") as HTMLButtonElement;
    const stift = wurzel.querySelector("[aria-label='Stift']") as HTMLButtonElement;
    expect(marker.getAttribute("aria-pressed")).toBe("false");
    expect(stift.getAttribute("aria-pressed")).toBe("false");

    await act(async () => marker.click());
    expect(marker.getAttribute("aria-pressed")).toBe("true");
    expect(stift.getAttribute("aria-pressed")).toBe("false");
    expect(dokument.werkzeug).toHaveBeenLastCalledWith("marker");

    await act(async () => stift.click());
    expect(marker.getAttribute("aria-pressed")).toBe("false");
    expect(stift.getAttribute("aria-pressed")).toBe("true");
    expect(dokument.werkzeug).toHaveBeenLastCalledWith("stift");

    await act(async () => stift.click());
    expect(marker.getAttribute("aria-pressed")).toBe("false");
    expect(stift.getAttribute("aria-pressed")).toBe("false");
    expect(dokument.werkzeug).toHaveBeenLastCalledWith("aus");

    // Esc puts it down (F30), not from a field and not when someone else took the key.
    const esc = (ziel: EventTarget, init: KeyboardEventInit = {}) =>
      act(async () => ziel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init })));
    await act(async () => marker.click());
    const feld = document.createElement("input");
    document.body.append(feld);
    await esc(feld);
    expect(marker.getAttribute("aria-pressed")).toBe("true");
    const schon = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    schon.preventDefault();
    await act(async () => wurzel.dispatchEvent(schon));
    expect(marker.getAttribute("aria-pressed")).toBe("true");
    await esc(wurzel);
    expect(marker.getAttribute("aria-pressed")).toBe("false");
    expect(dokument.werkzeug).toHaveBeenLastCalledWith("aus");
    feld.remove();
  });

  it("saves annotations on file switch or unmount only when modified", async () => {
    const schreiben = vi.fn(async () => {});
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster
          datei="a.pdf"
          seite={1}
          lesen={async () => new ArrayBuffer(1)}
          schreiben={schreiben}
          onFehler={() => {}}
        />,
      ),
    );

    // Switch without changes -> no write.
    await act(async () =>
      root.render(
        <PdfFenster
          datei="b.pdf"
          seite={1}
          lesen={async () => new ArrayBuffer(1)}
          schreiben={schreiben}
          onFehler={() => {}}
        />,
      ),
    );
    expect(schreiben).not.toHaveBeenCalled();

    // Modified -> switching writes a.pdf? No, currently open is b.pdf: switching to c.pdf writes b.pdf,
    // and unmounting c.pdf writes c.pdf.
    const bytes = new Uint8Array([37, 80, 68, 70]);
    dokument.speichere.mockResolvedValue({ daten: bytes, gezeichnet: [] });
    await act(async () =>
      root.render(
        <PdfFenster
          datei="c.pdf"
          seite={1}
          lesen={async () => new ArrayBuffer(1)}
          schreiben={schreiben}
          onFehler={() => {}}
        />,
      ),
    );
    expect(schreiben).toHaveBeenCalledWith("b.pdf", bytes, STAND_NULL);

    await act(async () => root.unmount());
    expect(schreiben).toHaveBeenLastCalledWith("c.pdf", bytes, STAND_NULL);
    expect(schreiben).toHaveBeenCalledTimes(2);
  });

  it("logs each drawn page and tool once the file is written, the marker as textmarker", async () => {
    const reihenfolge: string[] = [];
    const schreiben = vi.fn(async () => {
      reihenfolge.push("schreiben");
    });
    protokolliere.mockImplementation(async () => {
      reihenfolge.push("log");
    });
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster datei="T3/a.pdf" seite={1} kennung="01J0000000000000000000000A" cortex="T3" brett="B1" lesen={async () => new ArrayBuffer(1)} schreiben={schreiben} onFehler={() => {}} />,
      ),
    );
    dokument.speichere.mockResolvedValue({
      daten: new Uint8Array([1]),
      gezeichnet: [
        { seite: 2, werkzeug: "marker" },
        { seite: 3, werkzeug: "stift" },
      ],
    });
    await act(async () => root.unmount());
    const wo = { datei: "01J0000000000000000000000A", cortex: "T3", brett: "B1" };
    expect(protokolliere.mock.calls.map((c) => c[0])).toEqual([
      { art: "wb_pdf_gezeichnet", seite: 2, werkzeug: "textmarker", ...wo },
      { art: "wb_pdf_gezeichnet", seite: 3, werkzeug: "stift", ...wo },
    ]);
    expect(reihenfolge).toEqual(["schreiben", "log", "log"]);
  });

  it("names the PDF that was drawn in, not the one switched to", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    const fenster = (datei: string, kennung: string) => (
      <PdfFenster datei={datei} seite={1} kennung={kennung} lesen={async () => new ArrayBuffer(1)} schreiben={async () => {}} onFehler={() => {}} />
    );
    await act(async () => root.render(fenster("Skript.pdf", "K-SKRIPT")));
    dokument.speichere.mockResolvedValueOnce({ daten: new Uint8Array([1]), gezeichnet: [{ seite: 42, werkzeug: "marker" }] });
    await act(async () => root.render(fenster("Blatt.pdf", "K-BLATT")));
    expect(protokolliere).toHaveBeenCalledWith({ art: "wb_pdf_gezeichnet", seite: 42, werkzeug: "textmarker", datei: "K-SKRIPT" });
  });

  it("lays his strokes on the newer file when it changed since he opened it, and opens that (0.7, C2)", async () => {
    const lesen = vi.fn(async () => new ArrayBuffer(1));
    const schreiben = vi.fn(async (_d: string, _daten: Uint8Array, stand: string) => {
      if (stand === STAND_NULL) throw "a.pdf hat sich inzwischen geändert, es wurde nichts gespeichert.";
    });
    const fehler = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="a.pdf" seite={1} lesen={lesen} schreiben={schreiben} onFehler={fehler} />));
    // Meanwhile the tutor's window saved its strokes: the file is another one.
    const fremd = new Uint8Array([9]).buffer;
    lesen.mockResolvedValueOnce(fremd);
    const beides = new Uint8Array([9, 1]);
    dokument.legeAuf.mockResolvedValueOnce(beides);
    const gescheitert = vi.fn();
    dokument.speichere.mockResolvedValueOnce({ daten: new Uint8Array([1]), gezeichnet: [{ seite: 1, werkzeug: "stift" }], gescheitert });
    await act(async () => allesSpeichern());

    expect(gescheitert).not.toHaveBeenCalled();
    expect(dokument.legeAuf).toHaveBeenCalledWith(fremd);
    expect(schreiben).toHaveBeenLastCalledWith("a.pdf", beides, "v9");
    expect(fehler).not.toHaveBeenCalled();
    expect(protokolliere).toHaveBeenCalledTimes(1);
    // The view opens what is on disk now, so the next save starts from there.
    expect(lesen).toHaveBeenCalledTimes(3);
  });

  it("gives the strokes back once when writing onto the newer file fails too, and logs nothing (0.7, B2 with C2)", async () => {
    const schreiben = vi
      .fn(async (_d: string, _daten: Uint8Array, _stand: string) => {})
      .mockRejectedValueOnce("a.pdf hat sich inzwischen geändert, es wurde nichts gespeichert.")
      .mockRejectedValueOnce("Datei gesperrt");
    const fehler = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="a.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} schreiben={schreiben} onFehler={fehler} />));
    dokument.legeAuf.mockResolvedValueOnce(new Uint8Array([9, 1]));
    const gescheitert = vi.fn();
    dokument.speichere.mockResolvedValueOnce({ daten: new Uint8Array([1]), gezeichnet: [{ seite: 1, werkzeug: "stift" }], gescheitert });
    await act(async () => allesSpeichern());

    expect(schreiben).toHaveBeenCalledTimes(2);
    expect(gescheitert).toHaveBeenCalledOnce();
    expect(fehler).toHaveBeenCalledWith("Datei gesperrt");
    expect(protokolliere).not.toHaveBeenCalled();
  });

  it("rests the pen before reading the newer file in a conflict merge and restores it on failure", async () => {
    const folge: string[] = [];
    const lesen = vi.fn(async () => new ArrayBuffer(1));
    const schreiben = vi
      .fn(async (_d: string, _daten: Uint8Array, _stand: string) => {})
      .mockRejectedValueOnce("a.pdf hat sich inzwischen geändert, es wurde nichts gespeichert.")
      .mockRejectedValueOnce("Datei gesperrt");
    const fehler = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="a.pdf" seite={1} lesen={lesen} schreiben={schreiben} onFehler={fehler} />));
    await act(async () => wurzel.querySelector<HTMLElement>("[aria-label='Stift']")!.click());
    dokument.werkzeug.mockImplementation((w: string) => {
      folge.push(`werkzeug:${w}`);
    });
    lesen.mockImplementationOnce(async () => {
      folge.push("lesen:frisch");
      return new Uint8Array([9]).buffer;
    });
    dokument.legeAuf.mockResolvedValueOnce(new Uint8Array([9, 1]));
    dokument.speichere.mockResolvedValueOnce({
      daten: new Uint8Array([1]),
      gezeichnet: [{ seite: 1, werkzeug: "stift" }],
      gescheitert: vi.fn(),
    });
    await act(async () => allesSpeichern());
    dokument.werkzeug.mockReset();

    expect(folge).toEqual(["werkzeug:aus", "lesen:frisch", "werkzeug:stift"]);
    expect(fehler).toHaveBeenCalledWith("Datei gesperrt");
  });

  it("blocks tool switches and text-selection highlights while a conflict merge is paused", async () => {
    const { auswahlAktionenFuer } = await import("../feedback/auswahl-aktionen");
    const markiereAuswahl = vi.fn(async () => {});
    (dokument as unknown as { markiereAuswahl?: (f: string) => Promise<void> }).markiereAuswahl = markiereAuswahl;
    const lesen = vi.fn(async () => new ArrayBuffer(1));
    const schreiben = vi
      .fn(async (_d: string, _daten: Uint8Array, _stand: string) => {})
      .mockRejectedValueOnce("a.pdf hat sich inzwischen geändert, es wurde nichts gespeichert.")
      .mockRejectedValueOnce("Datei gesperrt");
    const fehler = vi.fn();
    let legeAufFertig!: (daten: Uint8Array<ArrayBuffer>) => void;
    dokument.legeAuf.mockImplementationOnce(
      () =>
        new Promise<Uint8Array<ArrayBuffer>>((resolve) => {
          legeAufFertig = resolve;
        }),
    );
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="a.pdf" seite={1} lesen={lesen} schreiben={schreiben} onFehler={fehler} />));
    const stiftKnopf = wurzel.querySelector<HTMLElement>("[aria-label='Stift']")!;
    const markerKnopf = wurzel.querySelector<HTMLElement>("[aria-label='Textmarker']")!;
    await act(async () => stiftKnopf.click());
    dokument.werkzeug.mockClear();

    dokument.speichere.mockResolvedValueOnce({
      daten: new Uint8Array([1]),
      gezeichnet: [{ seite: 1, werkzeug: "stift" }],
      gescheitert: vi.fn(),
    });
    const speicherLauf = allesSpeichern();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(dokument.werkzeug).toHaveBeenCalledWith("aus");
    dokument.werkzeug.mockClear();

    // Toggling tools or highlighting text while paused must not touch the old document.
    const aktionen = auswahlAktionenFuer(blatt(1)!);
    await act(async () => aktionen?.markiere?.("#FFFF98"));
    await act(async () => markerKnopf.click());
    expect(markiereAuswahl).not.toHaveBeenCalled();
    expect(dokument.werkzeug).not.toHaveBeenCalled();

    // When the merge fails, the latest tool choice is restored on the old document.
    await act(async () => {
      legeAufFertig(new Uint8Array([9, 1]));
      await speicherLauf;
    });
    expect(dokument.werkzeug).toHaveBeenCalledWith("marker");
    expect(fehler).toHaveBeenCalledWith("Datei gesperrt");
  });

  it("reloads the merged PDF even when protokolliere fails after a conflict write", async () => {
    const lesen = vi.fn(async () => new ArrayBuffer(1));
    const schreiben = vi
      .fn(async (_d: string, _daten: Uint8Array, _stand: string) => {})
      .mockRejectedValueOnce("a.pdf hat sich inzwischen geändert, es wurde nichts gespeichert.");
    const fehler = vi.fn();
    protokolliere.mockRejectedValueOnce("protokoll kaputt");
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="a.pdf" seite={1} lesen={lesen} schreiben={schreiben} onFehler={fehler} />));
    const stiftKnopf = wurzel.querySelector<HTMLElement>("[aria-label='Stift']")!;
    await act(async () => stiftKnopf.click());
    dokument.werkzeug.mockClear();
    lesen.mockResolvedValueOnce(new Uint8Array([9]).buffer);
    dokument.legeAuf.mockResolvedValueOnce(new Uint8Array([9, 1]));
    dokument.speichere.mockResolvedValueOnce({
      daten: new Uint8Array([1]),
      gezeichnet: [{ seite: 1, werkzeug: "stift" }],
      gescheitert: vi.fn(),
    });
    await act(async () => allesSpeichern());

    expect(fehler).toHaveBeenCalledWith("protokoll kaputt");
    // Read once on open, once for merge, once on reload.
    expect(lesen).toHaveBeenCalledTimes(3);
    expect(dokument.werkzeug).toHaveBeenLastCalledWith("stift");
  });

  it("names a PDF without fixed ID as quelle and logs nothing when nothing changed", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="Optik/Skript.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} schreiben={async () => {}} onFehler={() => {}} />));
    dokument.speichere.mockResolvedValueOnce(null);
    await act(async () => allesSpeichern());
    expect(protokolliere).not.toHaveBeenCalled();
    // Closing the app saves the open PDF through the same path as the open notes.
    dokument.speichere.mockResolvedValueOnce({ daten: new Uint8Array([1]), gezeichnet: [{ seite: 1, werkzeug: "stift" }] });
    await act(async () => allesSpeichern());
    expect(protokolliere).toHaveBeenCalledWith({ art: "wb_pdf_gezeichnet", seite: 1, werkzeug: "stift", quelle: "Optik/Skript.pdf" });
  });

  it("tells the document when the file could not be written, and logs nothing (0.7, B2)", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    const fehler = vi.fn();
    const schreiben = vi.fn(async () => Promise.reject("Datei gesperrt"));
    await act(async () => root.render(<PdfFenster datei="a.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} schreiben={schreiben} onFehler={fehler} />));
    const gescheitert = vi.fn();
    dokument.speichere.mockResolvedValueOnce({ daten: new Uint8Array([1]), gezeichnet: [{ seite: 1, werkzeug: "stift" }], gescheitert });
    await act(async () => allesSpeichern());
    expect(gescheitert).toHaveBeenCalledOnce();
    expect(fehler).toHaveBeenCalledWith("Datei gesperrt");
    expect(protokolliere).not.toHaveBeenCalled();
  });

  it("offers notes for a PDF read by its quelle, one tool at a time, and shows those of the page", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    const knopf = (name: string) => wurzel.querySelector<HTMLButtonElement>(`[aria-label^='${name}']`)!;
    await act(async () => root.render(<PdfFenster datei="Skript.pdf" seite={1} onFehler={() => {}} />));
    expect(wurzel.querySelector(".pdf-notiz-marke")).toBeNull();
    await act(async () => knopf("Notiz").click());
    expect(wurzel.querySelector(".pdf-notiz-flaeche")).not.toBeNull();
    // The pen takes the pointer: no place for a note is picked meanwhile.
    await act(async () => knopf("Stift").click());
    expect(knopf("Notiz").getAttribute("aria-pressed")).toBe("false");
    expect(wurzel.querySelector(".pdf-notiz-flaeche")).toBeNull();
    await act(async () => knopf("Notiz").click());
    expect(dokument.werkzeug).toHaveBeenLastCalledWith("aus");
    // The tutor's note on page 2 shows there.
    await act(async () => wurzel.querySelector<HTMLElement>("[aria-label='Nächste Seite']")!.click());
    expect(wurzel.querySelector(".pdf-notiz-marke")!.textContent).toBe("Notiz vom Tutor");

    // A file read another way (the Explorer) has no notes yet.
    await act(async () => root.render(<PdfFenster datei="fremd.pdf" seite={2} lesen={async () => new ArrayBuffer(1)} schreiben={async () => {}} onFehler={() => {}} />));
    expect(knopf("Notiz")).toBeNull();
    expect(wurzel.querySelector(".pdf-notiz-marke")).toBeNull();
  });

  it("hides annotation switches when custom lesen comes without schreiben", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster datei="fremd.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />,
      ),
    );
    expect(wurzel.querySelector("[aria-label='Textmarker']")).toBeNull();
    expect(wurzel.querySelector("[aria-label='Stift']")).toBeNull();
    dokument.speichere.mockResolvedValue({ daten: new Uint8Array([1, 2]), gezeichnet: [] });
    await act(async () => root.unmount());
    expect(dokument.speichere).not.toHaveBeenCalled();
  });

  it("jumps inside the viewer when an internal PDF link is clicked (0.8.9, A3, point 17) and skips wo_bin_ich when melden is false", async () => {
    dokument.links.mockImplementation(async (s) => (s === 1 ? [{ seite: 7, bereich: { x: 0.1, y: 0.2, b: 0.4, h: 0.03 } }] : []));
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster datei="kachel.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} melden={false} onFehler={() => {}} />,
      ),
    );
    expect(appZustand().pdf).toBeNull();
    const flaeche = wurzel.querySelector<HTMLElement>(".pdf-flaeche")!;
    const scrollTo = vi.fn();
    flaeche.scrollTo = scrollTo;
    const link = wurzel.querySelector<HTMLButtonElement>(".pdf-link")!;
    expect(link).not.toBeNull();
    expect(link.getAttribute("aria-label")).toBe("Zu Seite 7");
    await act(async () => link.click());
    expect(wurzel.querySelector<HTMLInputElement>("input[aria-label='Seite']")!.value).toBe("7");
    expect(scrollTo).toHaveBeenCalledWith({ top: (blatt(7) as HTMLElement).offsetTop });
  });

  it("registers selection highlight and note actions on the PDF window, also with custom note handlers", async () => {
    const { auswahlAktionenFuer } = await import("../feedback/auswahl-aktionen");
    const markiereAuswahl = vi.fn();
    (dokument as unknown as { markiereAuswahl?: (f: string) => void }).markiereAuswahl = markiereAuswahl;
    const notizenLesen = vi.fn(async () => []);
    const notizSetzen = vi.fn(
      async (): Promise<[{ notiz: string; seite: number; x: number; y: number; text: string; wer: "ich" }, string | null]> => [
        { notiz: "N1", seite: 1, x: 0.5, y: 0.5, text: "Test", wer: "ich" },
        null,
      ],
    );
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster
          datei="Skript.pdf"
          seite={1}
          lesen={async () => new ArrayBuffer(1)}
          schreiben={async () => {}}
          notizenLesen={notizenLesen}
          notizSetzen={notizSetzen}
          onFehler={() => {}}
        />,
      ),
    );
    const blattEl = blatt(1)!;
    const aktionen = auswahlAktionenFuer(blattEl);
    expect(aktionen?.farben?.length).toBeGreaterThan(0);
    await act(async () => aktionen?.markiere?.("#FFFF98"));
    expect(markiereAuswahl).toHaveBeenCalledWith("#FFFF98");

    await act(async () => aktionen?.notiz?.({ x: 10, y: 20, b: 30, h: 10 }, blattEl));
    expect(wurzel.querySelector<HTMLTextAreaElement>('textarea[aria-label="Notiz"]')).not.toBeNull();
  });

  it("#1746a: saves annotations debounced after modification, immediately on markiereAuswahl/tool switch/Esc/beforeunload and before notizSetzen", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { auswahlAktionenFuer } = await import("../feedback/auswahl-aktionen");
      const reihenfolge: string[] = [];
      const bytes = new Uint8Array([37, 80, 68, 70]);
      const schreiben = vi.fn(async () => {
        reihenfolge.push("schreiben");
      });
      const notizSetzen = vi.fn(
        async (): Promise<[{ notiz: string; seite: number; x: number; y: number; text: string; wer: "ich" }, string | null]> => {
          reihenfolge.push("notiz");
          return [{ notiz: "N1", seite: 1, x: 0.5, y: 0.5, text: "Test", wer: "ich" }, null];
        },
      );
      (dokument as unknown as { markiereAuswahl?: (f: string) => Promise<void> }).markiereAuswahl = vi.fn(async () => {});

      wurzel = document.createElement("div");
      document.body.append(wurzel);
      root = createRoot(wurzel);
      await act(async () =>
        root.render(
          <PdfFenster
            datei="a.pdf"
            seite={1}
            lesen={async () => new ArrayBuffer(1)}
            schreiben={schreiben}
            notizenLesen={async () => []}
            notizSetzen={notizSetzen}
            onFehler={() => {}}
          />,
        ),
      );

      // 1) Floating highlight toolbar saves immediately after markiereAuswahl.
      dokument.speichere.mockResolvedValueOnce({ daten: bytes, gezeichnet: [{ seite: 1, werkzeug: "marker" }] });
      const aktionen = auswahlAktionenFuer(blatt(1)!);
      await act(async () => aktionen?.markiere?.("#FFFF98"));
      await act(async () => {});
      expect(schreiben).toHaveBeenCalledTimes(1);

      // 2) Interactive stroke modification triggers debounced save.
      dokument.speichere.mockResolvedValueOnce({ daten: bytes, gezeichnet: [{ seite: 1, werkzeug: "marker" }] });
      act(() => {
        for (const fn of aenderungHoerer) fn();
      });
      expect(schreiben).toHaveBeenCalledTimes(1);
      await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
      expect(schreiben).toHaveBeenCalledTimes(2);

      // 3) Tool switch and Esc flush pending edits immediately.
      const marker = wurzel.querySelector("[aria-label='Textmarker']") as HTMLButtonElement;
      await act(async () => marker.click());
      dokument.speichere.mockResolvedValueOnce({ daten: bytes, gezeichnet: [{ seite: 1, werkzeug: "marker" }] });
      await act(async () => marker.click());
      await act(async () => {});
      expect(schreiben).toHaveBeenCalledTimes(3);

      dokument.speichere.mockResolvedValueOnce({ daten: bytes, gezeichnet: [{ seite: 1, werkzeug: "stift" }] });
      await act(async () => wurzel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      await act(async () => {});
      expect(schreiben).toHaveBeenCalledTimes(4);

      // 4) beforeunload flushes immediately.
      dokument.speichere.mockResolvedValueOnce({ daten: bytes, gezeichnet: [{ seite: 1, werkzeug: "marker" }] });
      await act(async () => {
        window.dispatchEvent(new Event("beforeunload"));
      });
      expect(schreiben).toHaveBeenCalledTimes(5);

      // 5) Creating a note flushes pending PDF annotations before calling notizSetzen.
      reihenfolge.length = 0;
      dokument.speichere.mockResolvedValueOnce({ daten: bytes, gezeichnet: [{ seite: 1, werkzeug: "marker" }] });
      await act(async () => wurzel.querySelector<HTMLElement>("[aria-label^='Notiz']")!.click());
      await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));
      await act(async () => blatt(1).querySelector<HTMLElement>(".pdf-notiz-flaeche")!.click());
      const feld = blatt(1).querySelector<HTMLTextAreaElement>('textarea[aria-label="Notiz"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Vor Notiz");
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => blatt(1).querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(reihenfolge).toEqual(["schreiben", "notiz"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("#1746b: clamps out-of-range page input even when already on the last page", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<PdfFenster datei="lang.pdf" seite={24} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
    const feld = wurzel.querySelector<HTMLInputElement>("input[aria-label='Seite']")!;
    expect(feld.value).toBe("24");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "999");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(feld.value).toBe("24");
  });

  it("does not close and reload the PDF on a normal autosave without conflict", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const lesen = vi.fn(async () => new ArrayBuffer(1));
      const schreiben = vi.fn(async () => {});
      wurzel = document.createElement("div");
      document.body.append(wurzel);
      root = createRoot(wurzel);
      await act(async () =>
        root.render(<PdfFenster datei="a.pdf" seite={1} lesen={lesen} schreiben={schreiben} onFehler={() => {}} />),
      );
      expect(lesen).toHaveBeenCalledTimes(1);
      dokument.speichere.mockResolvedValueOnce({ daten: new Uint8Array([1, 2]), gezeichnet: [{ seite: 1, werkzeug: "stift" }] });
      act(() => {
        for (const fn of aenderungHoerer) fn();
      });
      await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
      expect(schreiben).toHaveBeenCalledTimes(1);
      expect(lesen).toHaveBeenCalledTimes(1);
      expect(dokument.schliesse).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("finishes saving annotations before closing the PDF document on unmount", async () => {
    const ablauf: string[] = [];
    let schreibFertig!: () => void;
    const schreiben = vi.fn(
      () =>
        new Promise<void>((ok) => {
          ablauf.push("schreiben-start");
          schreibFertig = () => {
            ablauf.push("schreiben-ende");
            ok();
          };
        }),
    );
    dokument.speichere.mockImplementationOnce(async () => {
      ablauf.push("speichere");
      return { daten: new Uint8Array([1, 2]), gezeichnet: [{ seite: 1, werkzeug: "stift" }] };
    });
    dokument.schliesse.mockImplementation(() => {
      ablauf.push("schliesse");
    });

    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(<PdfFenster datei="unmount.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} schreiben={schreiben} onFehler={() => {}} />),
    );
    act(() => {
      for (const fn of aenderungHoerer) fn();
    });
    await act(async () => root.unmount());
    expect(ablauf).toEqual(["speichere", "schreiben-start"]);
    expect(dokument.schliesse).not.toHaveBeenCalled();

    schreibFertig();
    await act(async () => {});
    expect(ablauf).toEqual(["speichere", "schreiben-start", "schreiben-ende", "schliesse"]);
  });

  it("synchronizes --scale-factor immediately on zoom before the debounced canvas re-render (#2409)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      dokument.zeichne.mockImplementationOnce(async (_seite, canvas, breite) => {
        canvas.width = breite;
        canvas.height = breite * 1.5;
        const b = canvas.parentElement!;
        b.dataset.basisBreite = "500";
        b.style.setProperty("--scale-factor", String(breite / 500));
      });
      wurzel = document.createElement("div");
      document.body.append(wurzel);
      root = createRoot(wurzel);
      await act(async () => root.render(<PdfFenster datei="zoom.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />));
      await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));
      const b = blatt(1) as HTMLElement;
      expect(Number(b.style.getPropertyValue("--scale-factor"))).toBeCloseTo(600 / 500, 6);

      // Zoom to 125% (w = 750): --scale-factor updates immediately, before the 150 ms debounce fires.
      await act(async () => wurzel.querySelector<HTMLButtonElement>("[aria-label='Größer']")!.click());
      expect(dokument.zeichne).toHaveBeenCalledTimes(1);
      expect(Number(b.style.getPropertyValue("--scale-factor"))).toBeCloseTo(750 / 500, 6);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores arbeitsort persistence unless arbeitsortMerken is enabled", async () => {
    const { arbeitsort } = await import("../arbeitsort/arbeitsort");
    arbeitsort.loesche();
    arbeitsort.setzeVault("/v");
    arbeitsort.aktualisiere({
      ansicht: "dateien",
      datei: { vault: "v1", kennung: "exp-1", pfad: "Skript.pdf", seite: 5, zoom: 125, scrollTop: 800 },
    });
    arbeitsort.sofortSpeichern();

    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster datei="eingebettet.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />,
      ),
    );
    arbeitsort.sofortSpeichern();
    expect(arbeitsort.lese()?.datei).toEqual({
      vault: "v1",
      kennung: "exp-1",
      pfad: "Skript.pdf",
      seite: 5,
      zoom: 125,
      scrollTop: 800,
    });
  });

  describe("coming back (3051)", () => {
    const zeige = async (sprung?: { seite: number; nr: number }, schreiben?: () => Promise<void>) => {
      wurzel = document.createElement("div");
      document.body.append(wurzel);
      root = createRoot(wurzel);
      await act(async () =>
        root.render(
          <PdfFenster
            datei="lang.pdf"
            seite={sprung?.seite ?? 1}
            sprung={sprung}
            merkeOrt={sprung ? "leiste:lang.pdf" : "datei:lang"}
            lesen={async () => new ArrayBuffer(1)}
            schreiben={schreiben}
            meta={async () => ({ mtimeMs: 1, groesse: 1 })}
            cacheSchluessel="datei:lang"
            onFehler={() => {}}
          />,
        ),
      );
    };
    const zu = () => {
      act(() => root.unmount());
      wurzel.remove();
    };
    const seite = () => wurzel.querySelector<HTMLInputElement>("input[aria-label='Seite']")!.value;
    const klick = (name: string) => act(async () => wurzel.querySelector<HTMLElement>(`[aria-label='${name}']`)!.click());

    it("comes back at page and zoom, and draws that page before the observer answers", async () => {
      await zeige();
      await klick("Nächste Seite");
      await klick("Nächste Seite");
      await klick("Größer");
      zu();
      dokument.zeichne.mockClear();
      await zeige();
      expect(seite()).toBe("3");
      expect(wurzel.querySelector(".pdf-zoom-wert")!.textContent).toBe("125 %");
      expect(dokument.zeichne.mock.calls[0]?.[0]).toBe(3);
    });

    it("does not repeat a jump already made, but makes a new one", async () => {
      await zeige({ seite: 5, nr: 7 });
      expect(seite()).toBe("5");
      await klick("Nächste Seite");
      zu();
      await zeige({ seite: 5, nr: 7 });
      expect(seite()).toBe("6");
      zu();
      await zeige({ seite: 9, nr: 8 });
      expect(seite()).toBe("9");
    });

    it("keeps the old version on screen until the changed file is read, then opens the new one", async () => {
      let fertig!: (r: unknown) => void;
      const neu = { ...dokument, seiten: 30, schliesse: vi.fn() };
      const treffer = (d: object, frisch: boolean) => ({ dokument: d, stand: "s", cacheHit: true, frisch: Promise.resolve(frisch) });
      pdfSofort.mockReturnValueOnce(treffer(dokument, false)).mockReturnValueOnce(treffer(neu, true));
      oeffnePdfGecacht.mockImplementationOnce(() => new Promise((r) => (fertig = r)));
      await zeige();
      expect(wurzel.querySelectorAll(".pdf-blatt")).toHaveLength(24);
      await act(async () => fertig({ dokument: neu, stand: "s2", cacheHit: false }));
      expect(wurzel.querySelectorAll(".pdf-blatt")).toHaveLength(30);
    });

    it("saves a stroke drawn while the new version is read before it swaps, and takes no new one meanwhile", async () => {
      const folge: string[] = [];
      let gelesen!: (r: unknown) => void;
      let geschrieben!: () => void;
      const treffer = (frisch: boolean) => ({ dokument, stand: "s", cacheHit: true, frisch: Promise.resolve(frisch) });
      pdfSofort.mockReturnValueOnce(treffer(false)).mockImplementationOnce(() => (folge.push("neu offen"), treffer(true)));
      oeffnePdfGecacht.mockImplementationOnce(() => new Promise((r) => (gelesen = r)));
      const schreiben = vi.fn(() => {
        folge.push("gesichert");
        return new Promise<void>((r) => (geschrieben = r));
      });
      await zeige(undefined, schreiben);
      await klick("Stift");
      dokument.speichere.mockResolvedValueOnce({ daten: new Uint8Array([1]), gezeichnet: [], gescheitert: () => {} });
      act(() => aenderungHoerer.forEach((fn) => fn()));
      await act(async () => gelesen({ dokument: { ...dokument, schliesse: vi.fn() }, stand: "s2", cacheHit: false }));
      expect(folge).toEqual(["gesichert"]);
      expect(dokument.werkzeug).toHaveBeenLastCalledWith("aus");
      await act(async () => geschrieben());
      expect(folge).toEqual(["gesichert", "neu offen"]);
      // The pen is his again in the new version.
      expect(dokument.werkzeug).toHaveBeenLastCalledWith("stift");
    });

    it("does not save a session place before the document has loaded, keeping the stored scrollTop", async () => {
      const { arbeitsort } = await import("../arbeitsort/arbeitsort");
      const { ladePdf } = await import("./pdf-laden");
      arbeitsort.loesche();
      arbeitsort.setzeVault("/v");
      arbeitsort.aktualisiere({
        ansicht: "dateien",
        datei: { vault: "v1", kennung: "exp-1", pfad: "lang-unfertig.pdf", seite: 6, zoom: 125, scrollTop: 1234 },
      });
      arbeitsort.sofortSpeichern();

      vi.mocked(ladePdf).mockImplementationOnce(() => new Promise(() => {}));
      const zeigeMitArbeitsort = async () => {
        wurzel = document.createElement("div");
        document.body.append(wurzel);
        root = createRoot(wurzel);
        await act(async () =>
          root.render(
            <PdfFenster
              datei="lang-unfertig.pdf"
              kennung="exp-1"
              seite={1}
              merkeOrt="datei:lang-unfertig"
              arbeitsortMerken
              lesen={async () => new ArrayBuffer(1)}
              onFehler={() => {}}
            />,
          ),
        );
      };
      await zeigeMitArbeitsort();
      zu();
      await zeigeMitArbeitsort();
      expect(seite()).toBe("6");
      expect(wurzel.querySelector<HTMLElement>(".pdf-flaeche")!.scrollTop).toBe(1234);
    });
  });

  it("restores page, zoom and scrollTop when arbeitsortMerken is enabled without overwriting scrollTop with 0", async () => {
    const { arbeitsort } = await import("../arbeitsort/arbeitsort");
    arbeitsort.loesche();
    arbeitsort.setzeVault("/v");
    arbeitsort.aktualisiere({
      ansicht: "dateien",
      datei: { vault: "v1", kennung: "exp-1", pfad: "lang.pdf", seite: 6, zoom: 125, scrollTop: 1234 },
    });
    arbeitsort.sofortSpeichern();

    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster
          datei="lang.pdf"
          kennung="exp-1"
          seite={1}
          arbeitsortMerken
          lesen={async () => new ArrayBuffer(1)}
          onFehler={() => {}}
        />,
      ),
    );
    expect(wurzel.querySelector<HTMLInputElement>("input[aria-label='Seite']")!.value).toBe("6");
    expect(wurzel.querySelector<HTMLElement>(".pdf-flaeche")!.scrollTop).toBe(1234);
    arbeitsort.sofortSpeichern();
    expect(arbeitsort.lese()?.datei).toEqual({
      vault: "v1",
      kennung: "exp-1",
      pfad: "lang.pdf",
      seite: 6,
      zoom: 125,
      scrollTop: 1234,
    });
  });

  it("keeps fast PDF switch bound to the old file's writer, reader, cache key and context", async () => {
    const lesenA = vi.fn(async () => new Uint8Array([1]).buffer);
    const lesenB = vi.fn(async () => new Uint8Array([2]).buffer);
    const schreibenA = vi.fn(async () => {});
    const schreibenB = vi.fn(async () => {});
    const fehler = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);

    await act(async () =>
      root.render(
        <PdfFenster
          datei="a.pdf"
          kennung="K-A"
          cortex="T3"
          brett="B1"
          cacheSchluessel="cache-a"
          seite={1}
          lesen={lesenA}
          schreiben={schreibenA}
          onFehler={fehler}
        />,
      ),
    );

    // Conflict on A while switching immediately to read-only B: A must use lesenA/schreibenA/cache-a/T3+B1.
    lesenA.mockResolvedValueOnce(new Uint8Array([9]).buffer);
    schreibenA.mockRejectedValueOnce("a.pdf hat sich inzwischen geändert.");
    dokument.legeAuf.mockResolvedValueOnce(new Uint8Array([9, 1]));
    dokument.speichere.mockResolvedValueOnce({
      daten: new Uint8Array([1]),
      gezeichnet: [{ seite: 3, werkzeug: "marker" }],
    });

    await act(async () =>
      root.render(
        <PdfFenster
          datei="b.pdf"
          kennung="K-B"
          cortex="T4"
          brett="B2"
          cacheSchluessel="cache-b"
          seite={1}
          lesen={lesenB}
          onFehler={fehler}
        />,
      ),
    );
    // Flush the chained save + conflict merge of A.
    await act(async () => {});
    await act(async () => {});

    expect(schreibenA).toHaveBeenCalledTimes(2);
    expect(schreibenA).toHaveBeenLastCalledWith("a.pdf", new Uint8Array([9, 1]), "v9");
    expect(schreibenB).not.toHaveBeenCalled();
    expect(lesenA).toHaveBeenCalledTimes(2);
    expect(lesenB).toHaveBeenCalledTimes(1);
    expect(pdfCacheUngueltig).toHaveBeenCalledWith("cache-a");
    expect(pdfCacheUngueltig).not.toHaveBeenCalledWith("cache-b");
    expect(protokolliere).toHaveBeenCalledWith({
      art: "wb_pdf_gezeichnet",
      seite: 3,
      werkzeug: "textmarker",
      datei: "K-A",
      cortex: "T3",
      brett: "B1",
    });
    expect(fehler).not.toHaveBeenCalled();
    // Conflict merge on A must NOT trigger a reload of B.
    expect(lesenB).toHaveBeenCalledTimes(1);
  });

  it("coalesces rapid scroll events with rAF and uses binary search on a 485-page PDF", async () => {
    dokument.seiten = 485;
    let offsetTopReads = 0;
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => rafQueue.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const origOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop")!;
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains("pdf-blatt")) {
          offsetTopReads++;
          return (Number(this.dataset.seite ?? 1) - 1) * 1000;
        }
        return origOffsetTop.get?.call(this) ?? 0;
      },
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(485_000);

    try {
      wurzel = document.createElement("div");
      document.body.append(wurzel);
      root = createRoot(wurzel);
      await act(async () =>
        root.render(<PdfFenster datei="gross.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />),
      );
      const fl = wurzel.querySelector<HTMLElement>(".pdf-flaeche")!;
      offsetTopReads = 0;

      // Rapid scroll bursts within one frame collapse into a single binary-search pass.
      await act(async () => {
        fl.scrollTop = 100_000;
        fl.dispatchEvent(new Event("scroll"));
        fl.scrollTop = 200_000;
        fl.dispatchEvent(new Event("scroll"));
        fl.scrollTop = 349_400;
        fl.dispatchEvent(new Event("scroll"));
      });
      // Before the animation frame runs, only one rAF callback is queued and no layout pass ran yet.
      expect(rafQueue).toHaveLength(1);
      expect(offsetTopReads).toBe(0);

      await act(async () => {
        rafQueue.shift()!(16);
      });
      expect(wurzel.querySelector<HTMLInputElement>("input[aria-label='Seite']")!.value).toBe("350");
      expect(offsetTopReads).toBeGreaterThan(0);
      expect(offsetTopReads).toBeLessThan(40);
    } finally {
      Object.defineProperty(HTMLElement.prototype, "offsetTop", origOffsetTop);
    }
  });

  it("remembers the last-used highlight color and applies it when activating Textmarker (#2603)", async () => {
    const { auswahlAktionenFuer } = await import("../feedback/auswahl-aktionen");
    const markerFarbe = vi.fn();
    (dokument as unknown as { markerFarbe?: (f: string) => void }).markerFarbe = markerFarbe;
    localStorage.removeItem("lern.pdfMarkerFarbe");
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    try {
      await act(async () =>
        root.render(<PdfFenster datei="Skript.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} schreiben={async () => {}} onFehler={() => {}} />),
      );
      const aktionen = auswahlAktionenFuer(blatt(1)!);
      await act(async () => aktionen?.markiere?.("#80EBFF"));
      expect(localStorage.getItem("lern.pdfMarkerFarbe")).toBe("#80EBFF");
      markerFarbe.mockClear();
      await act(async () => (wurzel.querySelector("[aria-label='Textmarker']") as HTMLButtonElement).click());
      expect(markerFarbe).toHaveBeenCalledWith("#80EBFF");
      expect(dokument.werkzeug).toHaveBeenLastCalledWith("marker");
    } finally {
      localStorage.removeItem("lern.pdfMarkerFarbe");
      delete (dokument as unknown as { markerFarbe?: (f: string) => void }).markerFarbe;
    }
  });

  it("re-renders sharply after debounce when aussenSkala increases, quantizing and capping at 3 (#2600)", async () => {
    vi.useFakeTimers();
    try {
      wurzel = document.createElement("div");
      document.body.append(wurzel);
      root = createRoot(wurzel);
      await act(async () =>
        root.render(<PdfFenster datei="brett.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} aussenSkala={1} />),
      );
      await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));
      expect(dokument.zeichne).toHaveBeenCalledTimes(1);
      expect(dokument.zeichne).toHaveBeenLastCalledWith(1, expect.any(HTMLCanvasElement), 600);

      // Zooming out (< 1) keeps the 1x render without redundant re-rendering.
      await act(async () =>
        root.render(<PdfFenster datei="brett.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} aussenSkala={0.6} />),
      );
      await act(async () => vi.advanceTimersByTime(200));
      expect(dokument.zeichne).toHaveBeenCalledTimes(1);

      // Zooming in to 1.54 quantizes to 1.5 and waits for debounce before re-rendering.
      await act(async () =>
        root.render(<PdfFenster datei="brett.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} aussenSkala={1.54} />),
      );
      expect(dokument.zeichne).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTime(200));
      expect(dokument.zeichne).toHaveBeenCalledTimes(2);
      expect(dokument.zeichne).toHaveBeenLastCalledWith(1, expect.any(HTMLCanvasElement), 600, undefined, 1.5);

      // Extreme board zoom (5x) is capped at 3x after debounce.
      await act(async () =>
        root.render(<PdfFenster datei="brett.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} aussenSkala={5} />),
      );
      await act(async () => vi.advanceTimersByTime(200));
      expect(dokument.zeichne).toHaveBeenCalledTimes(3);
      expect(dokument.zeichne).toHaveBeenLastCalledWith(1, expect.any(HTMLCanvasElement), 600, undefined, 3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("caps allocated DOM page canvases at 14 around the viewport and frees evicted canvases on jump (#2638)", async () => {
    const schuetzeSeiten = vi.fn();
    (dokument as unknown as { schuetzeSeiten?: (s: Iterable<number>) => void }).schuetzeSeiten = schuetzeSeiten;
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    try {
      await act(async () =>
        root.render(<PdfFenster datei="skript.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />),
      );
      // Even when 20 pages intersect (e.g. zoomed out on a tall screen), only the 14 closest are drawn.
      await act(async () =>
        nahe(Array.from({ length: 20 }, (_, i) => ({ target: blatt(i + 1), isIntersecting: true }))),
      );
      expect(dokument.zeichne).toHaveBeenCalledTimes(14);
      expect(dokument.zeichne.mock.calls.map((c) => c[0])).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
      ]);
      expect(schuetzeSeiten).toHaveBeenCalled();
      const geschuetzt = [...(schuetzeSeiten.mock.calls.at(-1)?.[0] as Iterable<number>)];
      expect(geschuetzt).toContain(1);
      expect(geschuetzt.length).toBeLessThanOrEqual(14);

      // Scrolling/jumping far away frees all previously drawn canvases (width = 0, height = 0).
      await act(async () =>
        nahe([
          ...Array.from({ length: 20 }, (_, i) => ({ target: blatt(i + 1), isIntersecting: false })),
          { target: blatt(22), isIntersecting: true },
          { target: blatt(23), isIntersecting: true },
        ]),
      );
      for (let p = 1; p <= 14; p++) {
        const c = blatt(p).querySelector("canvas");
        if (p === 1) {
          expect(c!.width).toBe(0);
          expect(c!.height).toBe(0);
        } else {
          expect(c).toBeNull();
        }
      }
      expect(dokument.seiteEntfernen).toHaveBeenCalledTimes(14);
    } finally {
      delete (dokument as unknown as { schuetzeSeiten?: (s: Iterable<number>) => void }).schuetzeSeiten;
    }
  });

  it("swallows RenderingCancelledException and AbortError during fast paging without calling onFehler (#2638)", async () => {
    const onFehler = vi.fn();
    const cancelErr = Object.assign(new Error("cancelled"), { name: "RenderingCancelledException" });
    dokument.zeichne.mockRejectedValueOnce(cancelErr);
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(<PdfFenster datei="skript.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={onFehler} />),
    );
    await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));
    expect(onFehler).not.toHaveBeenCalled();
  });

  it("reports inverse SyncTeX coordinates on double click and Ctrl+click only", async () => {
    const onSynctexKlick = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster
          datei="skript.pdf"
          seite={1}
          lesen={async () => new ArrayBuffer(1)}
          onSynctexKlick={onSynctexKlick}
          onFehler={() => {}}
        />,
      ),
    );
    const seite1 = blatt(1) as HTMLElement;
    seite1.style.setProperty("--scale-factor", "2");
    vi.spyOn(seite1, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 50,
      width: 600,
      height: 800,
      right: 700,
      bottom: 850,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    });

    await act(async () => void seite1.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 140, clientY: 90 })));
    expect(onSynctexKlick).not.toHaveBeenCalled();

    await act(async () => void seite1.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 140, clientY: 90 })));
    expect(onSynctexKlick).toHaveBeenLastCalledWith({ seite: 1, x: 20, y: 20 });

    await act(async () => void seite1.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true, clientX: 200, clientY: 150 })));
    expect(onSynctexKlick).toHaveBeenLastCalledWith({ seite: 1, x: 50, y: 50 });
  });

  it("renders <canvas> only on active/near pages and reuses cached defaultFormat across 500 pages (VF-20)", async () => {
    dokument.seiten = 500;
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(<PdfFenster datei="gross.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />),
    );
    expect(wurzel.querySelectorAll(".pdf-blatt")).toHaveLength(500);
    // Only page 1 (current `seite`) mounts a <canvas> before IntersectionObserver reports nearby pages.
    expect(wurzel.querySelectorAll(".pdf-blatt canvas")).toHaveLength(1);
    expect(blatt(1).querySelector("canvas")).not.toBeNull();
    expect(blatt(250).querySelector("canvas")).toBeNull();

    await act(async () => nahe([1, 2, 3].map((n) => ({ target: blatt(n), isIntersecting: true }))));
    expect(wurzel.querySelectorAll(".pdf-blatt canvas")).toHaveLength(3);
    // Default aspect ratio from page 1 (1.5) is applied to off-screen pages without O(N²) Object.values calls.
    expect((blatt(500) as HTMLElement).style.height).toBe("900px");
  });

  it("keeps rendered canvas pixels across re-renders and frees backing store only on unmount (VF-20)", async () => {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(<PdfFenster datei="bleibt.pdf" seite={1} lesen={async () => new ArrayBuffer(1)} onFehler={() => {}} />),
    );
    await act(async () => nahe([1, 2].map((n) => ({ target: blatt(n), isIntersecting: true }))));

    const canvas1 = blatt(1).querySelector("canvas")!;
    const canvas2 = blatt(2).querySelector("canvas")!;
    // After zeichne + setGezeichnet re-render, drawn canvases must keep their dimensions.
    expect(canvas1.width).toBe(600);
    expect(canvas1.height).toBe(900);
    expect(canvas2.width).toBe(600);
    expect(canvas2.height).toBe(900);

    // Trigger another PdfFenster re-render (pin mode toggle) and confirm canvases are NOT cleared.
    await act(async () => (wurzel.querySelector("[aria-label^='Anpinnen:']") as HTMLElement).click());
    expect(canvas1.width).toBe(600);
    expect(canvas1.height).toBe(900);
    expect(canvas2.width).toBe(600);
    expect(canvas2.height).toBe(900);

    // Moving page 2 out of view (auf -> false) unmounts its canvas and releases its backing store.
    await act(async () => nahe([{ target: blatt(2), isIntersecting: false }]));
    expect(blatt(2).querySelector("canvas")).toBeNull();
    expect(canvas2.width).toBe(0);
    expect(canvas2.height).toBe(0);
    expect(canvas1.width).toBe(600);
    expect(canvas1.height).toBe(900);
  });

  it("captures scan cut-out via zeichneAusschnitt and releases the temporary offscreen canvas in finally (VF-20)", async () => {
    const offscreenCanvases: HTMLCanvasElement[] = [];
    const zeichneAusschnitt = vi.fn(async (_seite: number, canvas: HTMLCanvasElement, breite: number) => {
      offscreenCanvases.push(canvas);
      canvas.width = Math.round(breite * 0.5);
      canvas.height = 400;
      vi.spyOn(canvas, "getContext").mockReturnValue({
        getImageData: () => ({ data: new Uint8ClampedArray([255, 255, 255, 255, ...Array(96).fill(255), 0, 0, 0, 255]) }),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(canvas, "toDataURL").mockReturnValue("data:image/jpeg;base64,ABC");
    });
    (dokument as unknown as { zeichneAusschnitt?: typeof zeichneAusschnitt }).zeichneAusschnitt = zeichneAusschnitt;
    const onStelle = vi.fn();
    const onFehler = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    try {
      await act(async () =>
        root.render(
          <PdfFenster
            datei="scan.pdf"
            seite={1}
            lesen={async () => new ArrayBuffer(1)}
            onStelle={onStelle}
            onFehler={onFehler}
          />,
        ),
      );
      await act(async () => nahe([{ target: blatt(1), isIntersecting: true }]));
      dokument.zeichne.mockClear();

      // Enter Ausschnitt mode and draw a frame on page 1.
      await act(async () => (wurzel.querySelector("[aria-label^='Ausschnitt:']") as HTMLElement).click());
      const schnitt = blatt(1).querySelector(".pdf-schnitt") as HTMLElement;
      vi.spyOn(schnitt, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 200,
        height: 200,
        right: 200,
        bottom: 200,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      await act(async () => {
        schnitt.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 20, clientY: 20 }));
      });
      await act(async () => {
        schnitt.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 120, clientY: 120 }));
      });
      await act(async () => {
        schnitt.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 120, clientY: 120 }));
      });

      const frageBtn = [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.includes("Frag zu dieser Stelle"))!;
      await act(async () => frageBtn.click());

      expect(zeichneAusschnitt).toHaveBeenCalledTimes(1);
      expect(dokument.zeichne).not.toHaveBeenCalled();
      expect(onStelle).toHaveBeenCalledWith(
        "frage",
        expect.objectContaining({ seite: 1, bild: { medientyp: "image/jpeg", daten: "data:image/jpeg;base64,ABC" } }),
      );
      expect(onFehler).not.toHaveBeenCalled();
      // Offscreen canvas backing store must be released immediately in finally.
      expect(offscreenCanvases).toHaveLength(1);
      expect(offscreenCanvases[0].width).toBe(0);
      expect(offscreenCanvases[0].height).toBe(0);
    } finally {
      delete (dokument as unknown as { zeichneAusschnitt?: typeof zeichneAusschnitt }).zeichneAusschnitt;
    }
  });

  it("does not re-read or re-parse the PDF after a real read/parse error in oeffnePdfGecacht (VF-20)", async () => {
    const { ladePdf } = await import("./pdf-laden");
    vi.mocked(ladePdf).mockClear();
    const lesen = vi.fn(async () => new ArrayBuffer(16));
    const meta = vi.fn(async () => ({ mtimeMs: 1000, groesse: 16 }));
    const onFehler = vi.fn();

    // Simulate oeffnePdfGecacht succeeding on meta(), reading bytes, and failing on PDF parse.
    oeffnePdfGecacht.mockImplementationOnce(async (opts: unknown) => {
      const o = opts as { meta: () => Promise<unknown>; lesen: () => Promise<ArrayBuffer> };
      await o.meta();
      await o.lesen();
      throw new Error("Invalid PDF structure");
    });

    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster
          datei="kaputt.pdf"
          seite={1}
          lesen={lesen}
          meta={meta}
          cacheSchluessel="pdf:kaputt.pdf"
          onFehler={onFehler}
        />,
      ),
    );

    expect(meta).toHaveBeenCalledTimes(1);
    expect(lesen).toHaveBeenCalledTimes(1);
    expect(ladePdf).not.toHaveBeenCalled();
    expect(onFehler).toHaveBeenCalledWith(expect.stringContaining("Invalid PDF structure"));
  });

  it("still falls back to direct read when meta() is unsupported (VF-20)", async () => {
    const { ladePdf } = await import("./pdf-laden");
    vi.mocked(ladePdf).mockClear();
    const lesen = vi.fn(async () => new ArrayBuffer(16));
    const meta = vi.fn(async () => Promise.reject(new Error("meta unsupported")));
    const onFehler = vi.fn();

    oeffnePdfGecacht.mockImplementationOnce(async (opts: unknown) => {
      const o = opts as { meta: () => Promise<unknown> };
      await o.meta();
      return { dokument, stand: "s1", cacheHit: false };
    });

    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <PdfFenster
          datei="fallback.pdf"
          seite={1}
          lesen={lesen}
          meta={meta}
          cacheSchluessel="pdf:fallback.pdf"
          onFehler={onFehler}
        />,
      ),
    );

    expect(meta).toHaveBeenCalledTimes(1);
    expect(lesen).toHaveBeenCalledTimes(1);
    expect(ladePdf).toHaveBeenCalledTimes(1);
    expect(onFehler).not.toHaveBeenCalled();
  });
});

