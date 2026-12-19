// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEISPIEL } from "./beispiel";
import { BrettAbspielen } from "./BrettAbspielen";
import { dateiname, ueberDemNamen } from "./KachelLeiste";
import { faerbe, textNeu, werkzeug } from "./werkzeug";
import { setzeTutorAnfragenZurueck } from "../tutor/anfrage";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

const protokoll = vi.hoisted(() => vi.fn(async (_befehl: string, _a?: unknown) => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke: protokoll }));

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
});
