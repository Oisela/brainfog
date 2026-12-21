// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEISPIEL } from "./beispiel";
import { BrettAbspielen } from "./BrettAbspielen";
import { dateiname, leistePlatz, ueberDemNamen } from "./KachelLeiste";
import { DATEI_OEFFNEN } from "../explorer/oeffnen";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { faerbe, textNeu, werkzeug } from "./werkzeug";
import { setzeTutorAnfragenZurueck } from "../tutor/anfrage";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

const protokoll = vi.hoisted(() => vi.fn(async (_befehl: string, _a?: unknown) => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke: protokoll, isTauri: () => false }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Teil 1 of docs/nachbau/obsidian-canvas.md (0.8.9, A1): the bar above the chosen tile and its colors.
const EIGEN: BrettLiegend = { art: "text", id: "EIGEN", text: "meins", wer: "ich", x: 3, y: 4 };
const GRAPH: BrettLiegend = {
  art: "graph",
  id: "GRAPH",
  x: 40,
  y: 40,
  b: 30,
  h: 20,
  funktionen: [{ ausdruck: "x" }],
  x_achse: { von: 0, bis: 1 },
  y_achse: { von: 0, bis: 1 },
  wer: "ich",
};
const BILD: BrettLiegend = { art: "bild", id: "BILD", pfad: "anhang/wb/Strahlengang.png", x: 80, y: 0, b: 20, h: 10, wer: "ich" };
const [TITEL] = BEISPIEL.elemente;
const STAND: BrettStand = { ...BEISPIEL, elemente: [...BEISPIEL.elemente, EIGEN, GRAPH, BILD] };

describe("Farbe und Text als Ereignis", () => {
  it("colors a tile with one of the seven, takes it off with null, and writes nothing that stays", () => {
    expect(faerbe(GRAPH, "gruen")).toEqual({ art: "brett_aendere", wer: "ich", id: "GRAPH", felder: { farbe: "gruen" } });
    expect(faerbe({ ...GRAPH, farbe: "gruen" }, null)).toEqual({ art: "brett_aendere", wer: "ich", id: "GRAPH", felder: { farbe: null } });
    expect(faerbe({ ...GRAPH, farbe: "gruen" }, "gruen")).toBeNull();
    expect(faerbe(GRAPH, null)).toBeNull();
  });

  it("changes his text, and nothing for a blank or the same one", () => {
    expect(textNeu(EIGEN, "  neu ")).toEqual({ art: "brett_aendere", wer: "ich", id: "EIGEN", felder: { text: "neu" } });
    expect(textNeu(EIGEN, "meins")).toBeNull();
    expect(textNeu(EIGEN, "  ")).toBeNull();
  });

  it("names the file a tile shows, with its ending", () => {
    expect(dateiname(BILD)).toBe("Strahlengang.png");
    expect(dateiname(GRAPH)).toBeUndefined();
  });

  it("lifts the floating bar cleanly above the file name of note, pdf and image tiles and the head of a solution sheet at every zoom (#2436)", () => {
    const NOTIZ: BrettLiegend = { art: "notiz", id: "N", ziel: "N1", x: 0, y: 0, b: 26, h: 14, wer: "ich" };
    const PDF = { art: "pdf", id: "P", ziel: "P1", x: 0, y: 0, b: 26, h: 14, wer: "ich" } as unknown as BrettLiegend;
    // `.lb-kopf` (style picker + PDF button) sits above the solution sheet like the file name.
    const LB = { art: "loesungsblatt", id: "L", ziel: "LB1", aufgabe: "1", x: 0, y: 0, b: 40, h: 40, wer: "tutor" } as unknown as BrettLiegend;
    for (const k of [0.4, 0.5, 0.8, 1, 1.5, 2]) {
      // `.kachel-datei` sits up to 36*k screen px above the tile top; `.kachel-leiste` adds 24 px base lift (--s6).
      for (const el of [NOTIZ, PDF, LB, BILD]) {
        expect(24 + ueberDemNamen(el, k)).toBeGreaterThanOrEqual(36 * k + 8);
      }
      expect(ueberDemNamen(GRAPH, k)).toBe(0);
    }
  });

  it("places .kachel-leiste clear of floating top bars, flipping below short tiles and clamping tall ones (#2520)", () => {
    expect(leistePlatz({ oben: 100, kachelOben: 100, kachelUnten: 300, minOben: 0, maxUnten: 720 })).toEqual({ oben: 100, unterhalb: false });
    expect(leistePlatz({ oben: 250, kachelOben: 250, kachelUnten: 450, minOben: 143, maxUnten: 720 })).toEqual({ oben: 250, unterhalb: false });
    // Short tile right under .wb-werkzeuge flips cleanly below itself.
    expect(leistePlatz({ oben: 160, kachelOben: 160, kachelUnten: 360, minOben: 143, maxUnten: 720 })).toEqual({ oben: 368, unterhalb: true });
    // Tall zoomed solution sheet (bottom off-screen) sits just below .lb-kopf (tile top edge).
    expect(leistePlatz({ oben: 166, kachelOben: 207, kachelUnten: 1565, minOben: 143, maxUnten: 860 })).toEqual({ oben: 211, unterhalb: true });
    // Scrolled past the top edge keeps the bar below .wb-werkzeuge and the top fade mask.
    expect(leistePlatz({ oben: 80, kachelOben: 80, kachelUnten: 1400, minOben: 143, maxUnten: 860 })).toEqual({ oben: 143, unterhalb: true });
  });

  it("places .kachel-leiste beside a tall tile instead of over it when room exists, and clamps horizontally (#2602)", () => {
    // Tall PDF tile: no room above or below, room on the right -> placed cleanly to the right.
    expect(
      leistePlatz({
        oben: 166,
        kachelOben: 207,
        kachelUnten: 1565,
        minOben: 143,
        maxUnten: 860,
        links: 640,
        kachelLinks: 340,
        kachelRechts: 940,
        minLinks: 0,
        maxRechts: 1280,
      }),
    ).toEqual({ oben: 211, unterhalb: true, links: 948, seite: "rechts" });

    // Tall PDF tile near the right edge: right too narrow, room on the left -> placed cleanly to the left.
    expect(
      leistePlatz({
        oben: 166,
        kachelOben: 207,
        kachelUnten: 1565,
        minOben: 143,
        maxUnten: 860,
        links: 940,
        kachelLinks: 640,
        kachelRechts: 1240,
        minLinks: 0,
        maxRechts: 1280,
      }),
    ).toEqual({ oben: 211, unterhalb: true, links: 632, seite: "links" });

    // Tall PDF tile filling all four sides: falls back inside top edge, clamped horizontally.
    expect(
      leistePlatz({
        oben: 166,
        kachelOben: 207,
        kachelUnten: 1565,
        minOben: 143,
        maxUnten: 860,
        links: 640,
        kachelLinks: 20,
        kachelRechts: 1260,
        minLinks: 0,
        maxRechts: 1280,
      }),
    ).toEqual({ oben: 211, unterhalb: true, links: 640 });

    // Tile panned partly off the left viewport edge: above-bar is clamped inside the viewport.
    expect(
      leistePlatz({
        oben: 300,
        kachelOben: 300,
        kachelUnten: 500,
        minOben: 143,
        maxUnten: 860,
        links: 20,
        kachelLinks: -180,
        kachelRechts: 220,
        minLinks: 0,
        maxRechts: 1280,
        breite: 160,
      }),
    ).toEqual({ oben: 300, unterhalb: false, links: 84 });
  });
});

describe("Leiste über der gewählten Kachel", () => {
  let box: HTMLDivElement;
  let root: Root;
  const aendern = vi.fn(async (_e: Record<string, unknown>) => STAND);
  const zeige = (stand: BrettStand) => act(async () => root.render(<BrettAbspielen stand={stand} aendern={aendern} />));
  beforeEach(async () => {
    aendern.mockClear();
    werkzeug.leere();
    werkzeug.setze("schieben");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    await zeige(STAND);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    setzeTutorAnfragenZurueck();
  });
  const zeiger = (ziel: Element, typ: string, x: number, y = 0) =>
    act(async () => void ziel.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y })));
  const tippe = async (ziel: Element) => {
    await zeiger(ziel, "pointerdown", 10, 10);
    await zeiger(ziel, "pointerup", 11, 10);
  };
  const raum = () => box.querySelector<HTMLElement>(".brett-raum")!;
  const stueck = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const leiste = () => box.querySelector<HTMLElement>(".kachel-leiste");
  const knopf = (name: string) => box.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
  const klick = (el: Element) => act(async () => void (el as HTMLElement).click());
  const taste = (key: string) => act(async () => void raum().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));

  it("shows a bold frame and the bar with remove, color and zoom when he clicks a tile (points 1, 2)", async () => {
    expect(leiste()).toBeNull();
    await tippe(stueck("GRAPH"));
    expect(box.querySelector('.kachel-rahmen.gewaehlt[data-fuer="GRAPH"]')).not.toBeNull();
    expect([...leiste()!.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Entfernen", "Farbe", "Auf die Kachel zoomen"]);
    // His own text has "Bearbeiten" too; the tutor's text does not.
    await tippe(stueck("EIGEN"));
    expect(knopf("Bearbeiten")).not.toBeNull();
    await tippe(stueck(TITEL.id));
    expect(leiste()).not.toBeNull();
    expect(knopf("Bearbeiten")).toBeNull();
  });

  it("does not choose while dragging, and only with the moving tool", async () => {
    await zeiger(stueck("GRAPH"), "pointerdown", 10);
    await zeiger(stueck("GRAPH"), "pointerup", 200);
    expect(leiste()).toBeNull();
    await act(async () => werkzeug.setze("stift"));
    await tippe(stueck("GRAPH"));
    expect(leiste()).toBeNull();
  });

  it("opens the colors under the bar, no color first and marked, and colors at once (points 3, 4)", async () => {
    await tippe(stueck("GRAPH"));
    await klick(knopf("Farbe")!);
    expect(knopf("Farbe")!.getAttribute("aria-expanded")).toBe("true");
    const punkte = [...box.querySelectorAll<HTMLButtonElement>(".kachel-farben button")];
    expect(punkte.map((b) => b.getAttribute("aria-label"))).toEqual(["Keine Farbe", "Akzent", "Grün", "Orange", "Pink", "Rot", "Tinte", "Grau", "Gelb", "Blau", "Himmelblau", "Türkis", "Hellgrün", "Mint", "Sand", "Pfirsich", "Rosa", "Lila", "Lavendel"]);
    expect(punkte.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", ...Array(18).fill("false")]);
    await klick(knopf("Grün")!);
    expect(aendern.mock.calls.map((c) => c[0])).toEqual([{ art: "brett_aendere", wer: "ich", id: "GRAPH", felder: { farbe: "gruen" } }]);
    expect(box.querySelector(".kachel-farben")).toBeNull();
    // Taken back like everything else he does.
    expect(werkzeug.tiefe(STAND.id)).toBe(1);
  });

  it("draws a colored tile with frame and tint in its color, also after a restart (point 5, test point 2)", async () => {
    // A restart is the state from the core again: the color comes from `farbe` alone.
    await act(async () => root.unmount());
    root = createRoot(box);
    await zeige({ ...STAND, elemente: STAND.elemente.map((e) => (e.id === "GRAPH" ? { ...e, farbe: "gruen" } : e)) });
    const rahmen = box.querySelector<HTMLElement>('.kachel-rahmen[data-fuer="GRAPH"]')!;
    expect(rahmen.classList.contains("gefaerbt")).toBe(true);
    expect(rahmen.style.color).toBe("var(--x2)");
    await tippe(stueck("GRAPH"));
    await klick(knopf("Farbe")!);
    expect(knopf("Grün")!.getAttribute("aria-pressed")).toBe("true");
    await klick(knopf("Keine Farbe")!);
    expect(aendern.mock.calls.at(-1)![0]).toEqual({ art: "brett_aendere", wer: "ich", id: "GRAPH", felder: { farbe: null } });
  });

  it("frames no text or formula: their color stays the color of the writing", async () => {
    // The tutor's formula in BEISPIEL is accent; it is not framed (Zeichenregel 6 keeps its meaning).
    expect(box.querySelector('.kachel-rahmen[data-fuer="01M75B3A1RF5KZNWJ47TAN9ZT2"]')).toBeNull();
  });

  it("names the file above a tile that shows one (point 6)", async () => {
    expect(box.querySelector('.kachel-datei[data-fuer="BILD"]')?.textContent).toBe("Strahlengang.png");
  });

  it("lays the chosen tile in front of the others and lets it back on letting go (feedback 5. 12.)", async () => {
    await tippe(stueck("GRAPH"));
    expect(stueck("GRAPH").hasAttribute("data-vorn")).toBe(true);
    expect(stueck("BILD").hasAttribute("data-vorn")).toBe(false);
    await tippe(stueck("BILD"));
    expect(stueck("GRAPH").hasAttribute("data-vorn")).toBe(false);
    expect(stueck("BILD").hasAttribute("data-vorn")).toBe(true);
    await taste("Escape");
    expect(box.querySelector("[data-vorn]")).toBeNull();
  });

  it("lets go of the tile on a click on the plane and with Esc (point 7)", async () => {
    await tippe(stueck("GRAPH"));
    await klick(knopf("Farbe")!);
    await tippe(raum());
    expect(leiste()).toBeNull();
    expect(box.querySelector(".kachel-farben")).toBeNull();
    await tippe(stueck("GRAPH"));
    await taste("Escape");
    expect(leiste()).toBeNull();
    expect(box.querySelector(".kachel-rahmen.gewaehlt")).toBeNull();
  });

  it("removes his tile with Entf and the button, not the tutor's (point 8)", async () => {
    await tippe(stueck("GRAPH"));
    await taste("Delete");
    expect(aendern.mock.calls.map((c) => c[0])).toEqual([{ art: "brett_weg", wer: "ich", id: "GRAPH" }]);
    expect(leiste()).toBeNull();
    await tippe(stueck("EIGEN"));
    await klick(knopf("Entfernen")!);
    expect(aendern.mock.calls.at(-1)![0]).toEqual({ art: "brett_weg", wer: "ich", id: "EIGEN" });
    aendern.mockClear();
    await tippe(stueck(TITEL.id));
    await taste("Delete");
    expect(aendern).not.toHaveBeenCalled();
    expect(box.querySelector('[role="status"].brett-hinweis')?.textContent).toContain("Tutor");
  });

  it("has buttons with spoken names in a toolbar, reachable with Tab (point 8)", async () => {
    await tippe(stueck("GRAPH"));
    const bar = leiste()!.querySelector('[role="toolbar"]')!;
    expect(bar.getAttribute("aria-label")).toBeTruthy();
    for (const b of bar.querySelectorAll("button")) {
      expect(b.getAttribute("aria-label")).toBeTruthy();
      expect(b.tabIndex).toBe(0);
    }
  });

  it("stands in the middle above the tile and zooms onto it (points 1, 2)", async () => {
    // happy-dom has no layout: every tile measures 300 × 200 px at its style's place.
    const zahl = (n: HTMLElement, k: "left" | "top") => parseFloat(n.style[k]) || 0;
    const eigenschaften = { offsetLeft: (n: HTMLElement) => zahl(n, "left"), offsetTop: (n: HTMLElement) => zahl(n, "top"), offsetWidth: () => 300, offsetHeight: () => 200 };
    const vorher = Object.keys(eigenschaften).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eigenschaften)) {
      Object.defineProperty(HTMLElement.prototype, k, {
        configurable: true,
        get(this: HTMLElement) {
          return f(this);
        },
      });
    }
    try {
      await zeige({ ...STAND, elemente: [GRAPH, EIGEN] });
      const kamera = () => /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!.slice(1).map(Number);
      await tippe(stueck("GRAPH"));
      const [x, y, k] = kamera();
      // GRAPH lies at 400 × 400 world pixels: the bar over the middle of its top edge.
      expect(parseFloat(leiste()!.style.left)).toBeCloseTo((400 + 150) * k + x);
      expect(parseFloat(leiste()!.style.top)).toBeCloseTo(400 * k + y);
      await klick(knopf("Auf die Kachel zoomen")!);
      const [x2, y2, k2] = kamera();
      expect([x2, y2, k2]).not.toEqual([x, y, k]);
      // The view now has the tile in its middle (800 × 600 without layout).
      expect((400 + 150) * k2 + x2).toBeCloseTo(400, 0);
    } finally {
      for (const [k, d] of vorher) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("edits his own text from the bar", async () => {
    await tippe(stueck("EIGEN"));
    await klick(knopf("Bearbeiten")!);
    const feld = box.querySelector<HTMLInputElement>(".brett-eigen")!;
    expect(feld.value).toBe("meins");
    feld.value = "deins";
    await act(async () => feld.blur());
    expect(aendern.mock.calls.map((c) => c[0])).toEqual([{ art: "brett_aendere", wer: "ich", id: "EIGEN", felder: { text: "deins" } }]);
  });

  it("positions the floating bar above a selected note tile's file name (#2436)", async () => {
    const NOTIZ: BrettLiegend = { art: "notiz", id: "NOTIZ", ziel: "N1", x: 10, y: 20, b: 26, h: 14, wer: "ich" };
    const zahl = (n: HTMLElement, k: "left" | "top" | "width" | "height") => parseFloat(n.style[k]) || 0;
    const eigenschaften = {
      offsetLeft: (n: HTMLElement) => zahl(n, "left"),
      offsetTop: (n: HTMLElement) => zahl(n, "top"),
      offsetWidth: (n: HTMLElement) => zahl(n, "width") || 260,
      offsetHeight: (n: HTMLElement) => zahl(n, "height") || 140,
    };
    const vorher = Object.keys(eigenschaften).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eigenschaften)) {
      Object.defineProperty(HTMLElement.prototype, k, {
        configurable: true,
        get(this: HTMLElement) {
          return f(this);
        },
      });
    }
    try {
      await zeige({ ...STAND, elemente: [NOTIZ] });
      await tippe(stueck("NOTIZ"));
      const [, y, k] = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!.slice(1).map(Number);
      const erwartetOben = 200 * k + y - ueberDemNamen(NOTIZ, k);
      expect(parseFloat(leiste()!.style.top)).toBeCloseTo(erwartetOben);
      expect(ueberDemNamen(NOTIZ, k)).toBeGreaterThan(0);
    } finally {
      for (const [k, d] of vorher) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("keeps the floating bar clear of .wb-werkzeuge on normal selection and flips below short tiles (#2520)", async () => {
    const wb = document.createElement("div");
    wb.className = "tutor-whiteboard";
    const wbKopf = document.createElement("div");
    wbKopf.className = "wb-kopf";
    const wbWerkzeuge = document.createElement("div");
    wbWerkzeuge.className = "wb-werkzeuge";
    wbKopf.append(wbWerkzeuge);
    const host = document.createElement("div");
    wb.append(wbKopf, host);
    document.body.append(wb);
    const wbRoot = createRoot(host);

    const origRect = HTMLElement.prototype.getBoundingClientRect;
    const origW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const origH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    const zahl = (n: HTMLElement, k: "left" | "top") => parseFloat(n.style[k]) || 0;
    const masse = {
      offsetLeft: (n: HTMLElement) => zahl(n, "left"),
      offsetTop: (n: HTMLElement) => zahl(n, "top"),
      offsetWidth: () => 300,
      offsetHeight: () => 200,
    };
    const vorher = Object.keys(masse).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(masse)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("brett-raum") ? 1000 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("brett-raum") ? 720 : 0; } });
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
      if (this.classList?.contains("wb-kopf")) return { top: 0, bottom: 127, left: 0, right: 1000, width: 1000, height: 127, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      if (this.classList?.contains("wb-werkzeuge")) return { top: 93, bottom: 127, left: 357, right: 643, width: 286, height: 34, x: 357, y: 93, toJSON: () => ({}) } as DOMRect;
      if (this.classList?.contains("brett-raum")) return { top: 0, bottom: 720, left: 0, right: 1000, width: 1000, height: 720, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      return origRect.call(this);
    };

    try {
      const nah: BrettLiegend = { ...GRAPH, id: "NAH", x: 35, y: 0 };
      const unten: BrettLiegend = { ...GRAPH, id: "UNTEN", x: 35, y: 40 };
      const stand: BrettStand = { ...STAND, id: "AT2520-KURZ", elemente: [nah, unten] };
      await act(async () => wbRoot.render(<BrettAbspielen stand={stand} aendern={aendern} />));
      await tippe(wb.querySelector<HTMLElement>('[data-id="NAH"]')!);

      const bar = wb.querySelector<HTMLElement>(".kachel-leiste")!;
      const oben = parseFloat(bar.style.top);
      const visTop = bar.classList.contains("unterhalb") ? oben : oben - 24 - 30;
      const visBottom = visTop + 30;
      const [, y, k] = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(wb.querySelector<HTMLElement>(".brett-welt")!.style.transform)!.slice(1).map(Number);
      // Precondition: NAH really sits close enough to .wb-werkzeuge that above-placement would overlap it.
      expect(y - 24 - 30).toBeLessThan(139);
      // Must clear .wb-werkzeuge (bottom 127) and the top fade mask (127 + 12 = 139).
      expect(visTop).toBeGreaterThanOrEqual(139);
      expect(visBottom).toBeLessThanOrEqual(720);
      // Short tile fits cleanly below itself instead of overlapping its top edge.
      expect(visTop).toBeGreaterThanOrEqual(200 * k + y);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origRect;
      for (const [k, d] of vorher) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
      if (origW) Object.defineProperty(HTMLElement.prototype, "clientWidth", origW);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      if (origH) Object.defineProperty(HTMLElement.prototype, "clientHeight", origH);
      else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
      await act(async () => wbRoot.unmount());
      wb.remove();
    }
  });

  it("offers 'Datei öffnen' in KachelLeiste for note and pdf tiles with a file target, and opens it in Dateien (#2595)", async () => {
    const geheZu = vi.fn();
    const nav: Navigation = {
      lernpfad: vi.fn(),
      lernZiel: null,
      alleLektionen: vi.fn(),
      oeffneFach: vi.fn(),
      fachZiel: null,
      oeffneKnoten: vi.fn(),
      knotenZiel: null,
      geheZu,
      leistenKlick: 0,
    };
    const NOTIZ: BrettLiegend = { art: "notiz", id: "N1", ziel: "01NOTIZ0000000000000000001", x: 10, y: 10, b: 26, h: 14, wer: "ich" };
    const NOTIZ_LEER: BrettLiegend = { art: "notiz", id: "N0", ziel: "", x: 40, y: 10, b: 26, h: 14, wer: "ich" };
    protokoll.mockImplementation(async (befehl: string, args?: unknown) => {
      if (befehl === "brett_kachel_datei" && (args as { ziel?: string })?.ziel === NOTIZ.ziel) {
        return ["v1", { kennung: NOTIZ.ziel, pfad: "Optik/Notiz.md", da: true, art: null, cortex: null, herkunft: null }] as never;
      }
      return null;
    });
    const geoeffnet: Array<{ vault: string; kennung: string }> = [];
    const beimOeffnen = (e: Event) => geoeffnet.push((e as CustomEvent<{ vault: string; kennung: string }>).detail);
    window.addEventListener(DATEI_OEFFNEN, beimOeffnen);
    try {
      const stand: BrettStand = { ...STAND, elemente: [GRAPH, NOTIZ, NOTIZ_LEER] };
      await act(async () =>
        root.render(
          <NavigationKontext.Provider value={nav}>
            <BrettAbspielen stand={stand} aendern={aendern} />
          </NavigationKontext.Provider>,
        ),
      );

      // Non-file tile and tile without target have no "Datei öffnen" button.
      await tippe(stueck("GRAPH"));
      expect(knopf("Datei öffnen")).toBeNull();
      await tippe(stueck("N0"));
      expect(knopf("Datei öffnen")).toBeNull();

      // Note tile with target shows "Datei öffnen" in KachelLeiste and opens it in Dateien.
      await tippe(stueck("N1"));
      const oeffnen = knopf("Datei öffnen");
      expect(oeffnen).not.toBeNull();
      await klick(oeffnen!);
      await act(async () => { await Promise.resolve(); });
      expect(geoeffnet).toEqual([{ vault: "v1", kennung: NOTIZ.ziel }]);
      expect(geheZu).toHaveBeenCalledWith("dateien");
    } finally {
      window.removeEventListener(DATEI_OEFFNEN, beimOeffnen);
      protokoll.mockReset();
      protokoll.mockImplementation(async () => null);
    }
  });

  it("moves .kachel-leiste synchronously during board pan, wheel zoom/pan and tile drag (#2601)", async () => {
    const PDF = { art: "pdf", id: "PDF1", ziel: "P1", x: 10, y: 15, b: 26, h: 20, wer: "ich" } as unknown as BrettLiegend;
    const zahl = (n: HTMLElement, k: "left" | "top" | "width" | "height") => parseFloat(n.style[k]) || 0;
    const masse = {
      offsetLeft: (n: HTMLElement) => zahl(n, "left"),
      offsetTop: (n: HTMLElement) => zahl(n, "top"),
      offsetWidth: (n: HTMLElement) => zahl(n, "width") || 260,
      offsetHeight: (n: HTMLElement) => zahl(n, "height") || 200,
    };
    const vorher = Object.keys(masse).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(masse)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    try {
      await zeige({ ...STAND, id: "AT2601-PDF", elemente: [PDF] });
      await tippe(stueck("PDF1"));
      const bar = leiste()!;
      const l0 = parseFloat(bar.style.left);
      const t0 = parseFloat(bar.style.top);

      // 1) Board pan via pointer drag: .kachel-leiste must follow immediately BEFORE pointerup.
      await zeiger(raum(), "pointerdown", 20, 20);
      await zeiger(raum(), "pointermove", 110, 65);
      expect(parseFloat(bar.style.left)).toBeCloseTo(l0 + 90, 1);
      expect(parseFloat(bar.style.top)).toBeCloseTo(t0 + 45, 1);
      await zeiger(raum(), "pointerup", 110, 65);

      const l1 = parseFloat(bar.style.left);
      const t1 = parseFloat(bar.style.top);
      // 2) Wheel pan: .kachel-leiste must move immediately BEFORE the 120 ms KAM_SYNC_MS timer.
      await act(async () => void raum().dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 40, deltaY: 30 })));
      expect(parseFloat(bar.style.left)).toBeCloseTo(l1 - 40, 1);
      expect(parseFloat(bar.style.top)).toBeCloseTo(t1 - 30, 1);

      // 3) Dragging the PDF tile itself: .kachel-leiste moves live during pointermove.
      const l2 = parseFloat(bar.style.left);
      const t2 = parseFloat(bar.style.top);
      await zeiger(stueck("PDF1"), "pointerdown", 100, 100);
      await zeiger(raum(), "pointermove", 160, 130);
      expect(parseFloat(bar.style.left)).toBeCloseTo(l2 + 60, 1);
      expect(parseFloat(bar.style.top)).toBeCloseTo(t2 + 30, 1);
      await zeiger(raum(), "pointerup", 160, 130);
    } finally {
      for (const [k, d] of vorher) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("places .kachel-leiste outside a tall PDF tile when space exists beside it (#2602)", async () => {
    const wb = document.createElement("div");
    wb.className = "tutor-whiteboard";
    const wbKopf = document.createElement("div");
    wbKopf.className = "wb-kopf";
    const wbWerkzeuge = document.createElement("div");
    wbWerkzeuge.className = "wb-werkzeuge";
    wbKopf.append(wbWerkzeuge);
    const host = document.createElement("div");
    wb.append(wbKopf, host);
    document.body.append(wb);
    const wbRoot = createRoot(host);

    const origRect = HTMLElement.prototype.getBoundingClientRect;
    const origW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const origH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    const zahl = (n: HTMLElement, k: "left" | "top" | "width" | "height") => parseFloat(n.style[k]) || 0;
    const masse = {
      offsetLeft: (n: HTMLElement) => zahl(n, "left"),
      offsetTop: (n: HTMLElement) => zahl(n, "top"),
      offsetWidth: (n: HTMLElement) => (n.classList?.contains("kachel-leiste") ? 140 : zahl(n, "width") || 480),
      offsetHeight: (n: HTMLElement) => zahl(n, "height") || 760,
    };
    const vorher = Object.keys(masse).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(masse)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("brett-raum") ? 1280 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("brett-raum") ? 720 : 0; } });
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
      if (this.classList?.contains("wb-kopf")) return { top: 0, bottom: 127, left: 0, right: 1280, width: 1280, height: 127, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      if (this.classList?.contains("wb-werkzeuge")) return { top: 93, bottom: 127, left: 497, right: 783, width: 286, height: 34, x: 497, y: 93, toJSON: () => ({}) } as DOMRect;
      if (this.classList?.contains("brett-raum")) return { top: 0, bottom: 720, left: 0, right: 1280, width: 1280, height: 720, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      return origRect.call(this);
    };

    try {
      const PDF = { art: "pdf", id: "PDF_HOCH", ziel: "P1", x: 0, y: 0, b: 48, h: 76, wer: "ich" } as unknown as BrettLiegend;
      const stand: BrettStand = { ...STAND, id: "AT2602-PDF", elemente: [PDF] };
      await act(async () => wbRoot.render(<BrettAbspielen stand={stand} aendern={aendern} />));
      await tippe(wb.querySelector<HTMLElement>('[data-id="PDF_HOCH"]')!);
      // Zoom onto the tall PDF so neither above nor below has room for the bar.
      await act(async () => wb.querySelector<HTMLButtonElement>('button[aria-label="Auf die Kachel zoomen"]')!.click());

      const bar = wb.querySelector<HTMLElement>(".kachel-leiste")!;
      const [x, y, k] = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(wb.querySelector<HTMLElement>(".brett-welt")!.style.transform)!.slice(1).map(Number);
      const tileLeft = x;
      const tileRight = x + 480 * k;
      const tileTop = y;
      const tileBottom = y + 760 * k;
      const barLeftStyle = parseFloat(bar.style.left);
      const barTopStyle = parseFloat(bar.style.top);
      const barW = 140;
      const barH = 30;
      const visLeft = bar.classList.contains("rechts") ? barLeftStyle : bar.classList.contains("links") ? barLeftStyle - barW : barLeftStyle - barW / 2;
      const visRight = visLeft + barW;
      const visTop = bar.classList.contains("unterhalb") ? barTopStyle : barTopStyle - 24 - barH;
      const visBottom = visTop + barH;

      // Must be completely outside the PDF tile (no overlap with the PDF surface) and inside the viewport.
      const ueberlappt = visRight > tileLeft && visLeft < tileRight && visBottom > tileTop && visTop < tileBottom;
      expect(ueberlappt).toBe(false);
      expect(visLeft).toBeGreaterThanOrEqual(0);
      expect(visRight).toBeLessThanOrEqual(1280);
      expect(visTop).toBeGreaterThanOrEqual(139);
      expect(visBottom).toBeLessThanOrEqual(720);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origRect;
      for (const [k, d] of vorher) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
      if (origW) Object.defineProperty(HTMLElement.prototype, "clientWidth", origW);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      if (origH) Object.defineProperty(HTMLElement.prototype, "clientHeight", origH);
      else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
      await act(async () => wbRoot.unmount());
      wb.remove();
    }
  });
});
