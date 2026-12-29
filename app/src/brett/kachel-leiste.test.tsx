// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEISPIEL } from "./beispiel";
import { BrettAbspielen } from "./BrettAbspielen";
import { dateiname, LEISTE_ABSTAND, leistePlatz, ueberDemNamen, type LeisteLage } from "./KachelLeiste";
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

  it("lifts the floating bar cleanly above the file name or title of note, pdf, image, group, excerpt and solution sheet tiles at every zoom (#2436, 3398)", () => {
    const NOTIZ: BrettLiegend = { art: "notiz", id: "N", ziel: "N1", x: 0, y: 0, b: 26, h: 14, wer: "ich" };
    const PDF = { art: "pdf", id: "P", ziel: "P1", x: 0, y: 0, b: 26, h: 14, wer: "ich" } as unknown as BrettLiegend;
    // `.lb-kopf` (style picker + PDF button) sits above the solution sheet like the file name.
    const LB = { art: "loesungsblatt", id: "L", ziel: "LB1", aufgabe: "1", x: 0, y: 0, b: 40, h: 40, wer: "tutor" } as unknown as BrettLiegend;
    const GRUPPE: BrettLiegend = { art: "gruppe", id: "G", titel: "Optik", x: 0, y: 0, b: 30, h: 20, wer: "ich" };
    const AUSSCHNITT = { art: "ausschnitt", id: "A", quelle: "Skript.pdf", seite: 1, bereich: { x: 0, y: 0, b: 1, h: 1 }, text: "", x: 0, y: 0, b: 26, h: 14, wer: "ich" } as unknown as BrettLiegend;
    const WEB_AUSZUG: BrettLiegend = { art: "web", id: "WA", url: "https://example.org", auszug: "Zitat", x: 0, y: 0, b: 26, h: 14, wer: "ich" };
    const WEB_BILD: BrettLiegend = { art: "web", id: "WB", url: "https://example.org", bild: "anhang/web.png", x: 0, y: 0, b: 26, h: 14, wer: "ich" };
    const WEB_NORMAL: BrettLiegend = { art: "web", id: "WN", url: "https://example.org", x: 0, y: 0, b: 26, h: 14, wer: "ich" };
    const FORMEL: BrettLiegend = { art: "formel", id: "F", formel: "$E = mc^2$", x: 0, y: 0, wer: "tutor" };
    for (const k of [0.4, 0.5, 0.8, 1, 1.5, 2]) {
      // `.kachel-datei` / `.brett-gruppe-titel` / `.brett-ausschnitt-quelle` sits up to 36*k screen px above the tile top; `.kachel-leiste` adds LEISTE_ABSTAND (8 px).
      for (const el of [NOTIZ, PDF, LB, BILD, GRUPPE, AUSSCHNITT, WEB_AUSZUG, WEB_BILD]) {
        expect(LEISTE_ABSTAND + ueberDemNamen(el, k)).toBeGreaterThanOrEqual(36 * k + LEISTE_ABSTAND);
      }
      expect(ueberDemNamen(WEB_NORMAL, k)).toBe(0);
      expect(ueberDemNamen(GRAPH, k)).toBe(0);
      expect(ueberDemNamen(FORMEL, k)).toBe(0);
    }
  });

  it("always keeps .kachel-leiste strictly outside tile bounds and resize handles, flipping below or sideways near top edge (#2520, 3398)", () => {
    const barBox = (lage: LeisteLage, mitteX: number, breite = 114, seiteH = 114) => {
      const x = lage.links ?? mitteX;
      if (lage.seite === "oben") return { l: x - breite / 2, r: x + breite / 2, t: lage.oben - LEISTE_ABSTAND - 30, b: lage.oben - LEISTE_ABSTAND };
      if (lage.seite === "unten") return { l: x - breite / 2, r: x + breite / 2, t: lage.oben, b: lage.oben + 30 };
      if (lage.seite === "rechts") return { l: x, r: x + 30, t: lage.oben, b: lage.oben + seiteH };
      return { l: x - 30, r: x, t: lage.oben, b: lage.oben + seiteH };
    };
    const pruefeAussen = (
      lage: LeisteLage,
      kachel: { l: number; r: number; t: number; b: number },
    ) => {
      const box = barBox(lage, (kachel.l + kachel.r) / 2);
      // Strictly outside tile bounds with >= 8 px gap (clears 6 px resize handles on all sides).
      const getrennt =
        box.b <= kachel.t - LEISTE_ABSTAND ||
        box.t >= kachel.b + LEISTE_ABSTAND ||
        box.r <= kachel.l - LEISTE_ABSTAND ||
        box.l >= kachel.r + LEISTE_ABSTAND;
      expect(getrennt).toBe(true);
    };

    // Normal placement above tile (with and without top header).
    expect(leistePlatz({ oben: 100, kachelOben: 100, kachelUnten: 300, minOben: 0, maxUnten: 720 })).toEqual({ oben: 100, unterhalb: false, seite: "oben" });
    expect(leistePlatz({ oben: 250, kachelOben: 250, kachelUnten: 450, minOben: 143, maxUnten: 720 })).toEqual({ oben: 250, unterhalb: false, seite: "oben" });

    // Tile near top viewport edge WITHOUT floating header (minOben = 0) flips cleanly below instead of clipping at top.
    const nahOhneKopf = leistePlatz({ links: 300, oben: 20, kachelLinks: 150, kachelRechts: 450, kachelOben: 20, kachelUnten: 220, minOben: 0, maxUnten: 720, minLinks: 0, maxRechts: 1000 });
    expect(nahOhneKopf).toEqual({ links: 300, oben: 228, unterhalb: true, seite: "unten" });
    pruefeAussen(nahOhneKopf, { l: 150, r: 450, t: 20, b: 220 });

    // Short tile right under .wb-werkzeuge flips cleanly below itself.
    expect(leistePlatz({ oben: 160, kachelOben: 160, kachelUnten: 360, minOben: 143, maxUnten: 720 })).toEqual({ oben: 368, unterhalb: true, seite: "unten" });

    // Tall zoomed tile (no room above or below) moves to the RIGHT outside the tile — never inside over content!
    const hochRechts = leistePlatz({
      links: 640,
      oben: 166,
      kachelLinks: 160,
      kachelRechts: 1120,
      kachelOben: 207,
      kachelUnten: 1565,
      minOben: 143,
      maxUnten: 860,
      minLinks: 0,
      maxRechts: 1280,
    });
    expect(hochRechts).toEqual({ links: 1128, oben: 207, unterhalb: false, seite: "rechts" });
    pruefeAussen(hochRechts, { l: 160, r: 1120, t: 207, b: 1565 });

    // Tall tile scrolled past the top edge stays right outside the tile and below minOben.
    const gescrollt = leistePlatz({
      links: 640,
      oben: 80,
      kachelLinks: 160,
      kachelRechts: 1120,
      kachelOben: 80,
      kachelUnten: 1400,
      minOben: 143,
      maxUnten: 860,
      minLinks: 0,
      maxRechts: 1280,
    });
    expect(gescrollt).toEqual({ links: 1128, oben: 143, unterhalb: false, seite: "rechts" });
    pruefeAussen(gescrollt, { l: 160, r: 1120, t: 80, b: 1400 });

    // Tall tile flush against right viewport edge moves to the LEFT outside the tile.
    const hochLinks = leistePlatz({
      links: 730,
      oben: 150,
      kachelLinks: 200,
      kachelRechts: 1260,
      kachelOben: 150,
      kachelUnten: 1200,
      minOben: 143,
      maxUnten: 860,
      minLinks: 0,
      maxRechts: 1280,
    });
    expect(hochLinks).toEqual({ links: 192, oben: 150, unterhalb: false, seite: "links" });
    pruefeAussen(hochLinks, { l: 200, r: 1260, t: 150, b: 1200 });

    // Narrow 800x720 zoomed solution sheet (24 px side margins) still stays outside tile and clears minOben.
    const schmal = leistePlatz({
      links: 400,
      oben: 151,
      kachelLinks: 24,
      kachelRechts: 776,
      kachelOben: 196,
      kachelUnten: 1260,
      minOben: 143,
      maxUnten: 720,
      minLinks: 0,
      maxRechts: 800,
    });
    expect(schmal.seite).toBe("rechts");
    expect(schmal.oben).toBeGreaterThanOrEqual(143);
    pruefeAussen(schmal, { l: 24, r: 776, t: 196, b: 1260 });

    // Tile partially clipped off the left viewport edge keeps even a 5-button (142 px) horizontal bar inside the viewport while staying above the tile.
    const linksRand = leistePlatz({
      links: 22,
      oben: 259,
      kachelLinks: -87,
      kachelRechts: 132,
      kachelOben: 259,
      kachelUnten: 625,
      minOben: 164,
      maxUnten: 720,
      minLinks: 0,
      maxRechts: 368,
    });
    expect(linksRand).toEqual({ links: 75, oben: 259, unterhalb: false, seite: "oben" });
    pruefeAussen(linksRand, { l: -87, r: 132, t: 259, b: 625 });
    const linksRandBox5 = barBox(linksRand, 22, 142, 142);
    expect(linksRandBox5.l).toBeGreaterThanOrEqual(0);
    expect(linksRandBox5.r).toBeLessThanOrEqual(368);

    // Mirror on right edge: 5-button (142 px) horizontal bar stays inside right viewport edge.
    const rechtsRand = leistePlatz({
      links: 345,
      oben: 259,
      kachelLinks: 236,
      kachelRechts: 455,
      kachelOben: 259,
      kachelUnten: 625,
      minOben: 164,
      maxUnten: 720,
      minLinks: 0,
      maxRechts: 368,
    });
    expect(rechtsRand).toEqual({ links: 293, oben: 259, unterhalb: false, seite: "oben" });
    const rechtsRandBox5 = barBox(rechtsRand, 345, 142, 142);
    expect(rechtsRandBox5.l).toBeGreaterThanOrEqual(0);
    expect(rechtsRandBox5.r).toBeLessThanOrEqual(368);

    // Tall 5-button note tile near the bottom viewport edge keeps the vertical bar (142 px tall) inside [minOben, maxUnten].
    const untenSeitlich = leistePlatz({
      links: 250,
      oben: 150,
      kachelLinks: 100,
      kachelRechts: 400,
      kachelOben: 650,
      kachelUnten: 1200,
      minOben: 143,
      maxUnten: 720,
      minLinks: 0,
      maxRechts: 1000,
    });
    expect(untenSeitlich.seite).toBe("rechts");
    pruefeAussen(untenSeitlich, { l: 100, r: 400, t: 650, b: 1200 });
    const untenBox5 = barBox(untenSeitlich, 250, 142, 142);
    expect(untenBox5.t).toBeGreaterThanOrEqual(143);
    expect(untenBox5.b).toBeLessThanOrEqual(720 - 4);

    // Extreme zoom: tile larger than viewport on all 4 sides still never places bar inside the tile.
    const riesig = leistePlatz({
      links: 650,
      oben: -80,
      kachelLinks: -100,
      kachelRechts: 1400,
      kachelOben: -80,
      kachelUnten: 1200,
      minOben: 143,
      maxUnten: 860,
      minLinks: 0,
      maxRechts: 1280,
    });
    pruefeAussen(riesig, { l: -100, r: 1400, t: -80, b: 1200 });
  });
});

describe("Leiste über der gewählten Kachel", () => {
  let box: HTMLDivElement;
  let root: Root;
  const aendern = vi.fn(async (_e: Record<string, unknown>) => STAND);
  const zeige = async (stand: BrettStand) => {
    if (stand.elemente.some((e) => e.art === "notiz")) await import("./kacheln/Notiz");
    await act(async () => {
      root.render(<BrettAbspielen stand={stand} aendern={aendern} />);
      await new Promise((r) => setTimeout(r, 0));
    });
  };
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

  it("positions the floating bar outside a tall tile near the top edge (sideways) and above a group tile's title (3398)", async () => {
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
      offsetWidth: (n: HTMLElement) => zahl(n, "width") || 400,
      offsetHeight: (n: HTMLElement) => zahl(n, "height") || 700,
    };
    const vorher = Object.keys(masse).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(masse)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("brett-raum") ? 1200 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("brett-raum") ? 720 : 0; } });
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
      if (this.classList?.contains("wb-kopf")) return { top: 0, bottom: 127, left: 0, right: 1200, width: 1200, height: 127, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      if (this.classList?.contains("wb-werkzeuge")) return { top: 93, bottom: 127, left: 457, right: 743, width: 286, height: 34, x: 457, y: 93, toJSON: () => ({}) } as DOMRect;
      if (this.classList?.contains("brett-raum")) return { top: 0, bottom: 720, left: 0, right: 1200, width: 1200, height: 720, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      return origRect.call(this);
    };

    try {
      const hoch: BrettLiegend = { ...GRAPH, id: "HOCH", x: 10, y: 0, b: 40, h: 70 };
      const gruppe: BrettLiegend = { art: "gruppe", id: "GRP", titel: "Mechanik", x: 60, y: 20, b: 30, h: 20, wer: "ich" };
      const stand: BrettStand = { ...STAND, id: "FB3398-AUSSEN", elemente: [hoch, gruppe] };
      await act(async () => wbRoot.render(<BrettAbspielen stand={stand} aendern={aendern} />));
      await tippe(wb.querySelector<HTMLElement>('[data-id="HOCH"]')!);

      // Zoom in onto the tall tile so neither above nor below fits inside the viewport.
      await klick(wb.querySelector<HTMLButtonElement>('button[aria-label="Auf die Kachel zoomen"]')!);
      const bar = wb.querySelector<HTMLElement>(".kachel-leiste")!;
      const [x, , k] = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(wb.querySelector<HTMLElement>(".brett-welt")!.style.transform)!.slice(1).map(Number);
      const tileLeft = 100 * k + x;
      const tileRight = (100 + 400) * k + x;
      const seite = bar.dataset.seite;
      const barLeft = parseFloat(bar.style.left);
      const barTop = parseFloat(bar.style.top);
      // Tall tile zoomed in has room neither above nor below: must sit strictly sideways outside the tile.
      expect(["rechts", "links"]).toContain(seite);
      if (seite === "rechts") {
        expect(bar.classList.contains("rechts")).toBe(true);
        expect(barLeft).toBeGreaterThanOrEqual(tileRight + LEISTE_ABSTAND - 0.5);
      } else {
        expect(bar.classList.contains("links")).toBe(true);
        expect(barLeft).toBeLessThanOrEqual(tileLeft - LEISTE_ABSTAND + 0.5);
      }
      expect(barTop).toBeGreaterThanOrEqual(143);
      expect(barTop).toBeLessThanOrEqual(720 - 4);

      // Group tile sits below minOben and lifts the bar above its `.brett-gruppe-titel`.
      await tippe(wb.querySelector<HTMLElement>('[data-id="GRP"] .brett-gruppe-titel')!);
      const grpBar = wb.querySelector<HTMLElement>(".kachel-leiste")!;
      expect(grpBar.dataset.seite).toBe("oben");
      const [, gy, gk] = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(wb.querySelector<HTMLElement>(".brett-welt")!.style.transform)!.slice(1).map(Number);
      const grpTileTop = 200 * gk + gy;
      const grpBarTop = parseFloat(grpBar.style.top);
      expect(ueberDemNamen(gruppe, gk)).toBeGreaterThan(0);
      expect(grpBarTop).toBeCloseTo(grpTileTop - ueberDemNamen(gruppe, gk));
      expect(grpBarTop - LEISTE_ABSTAND).toBeLessThanOrEqual(grpTileTop);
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
      await import("./kacheln/Notiz");
      await act(async () => {
        root.render(
          <NavigationKontext.Provider value={nav}>
            <BrettAbspielen stand={stand} aendern={aendern} />
          </NavigationKontext.Provider>,
        );
        await new Promise((r) => setTimeout(r, 0));
      });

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
});
