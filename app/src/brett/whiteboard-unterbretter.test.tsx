// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettFlaeche } from "./BrettFlaeche";
import { LoesungsblattKachel } from "./kacheln/Loesungsblatt";
import { beispiel } from "./kacheln/loesungsblatt.beispiel";
import { plan } from "./lektion";
import { splitAnsicht } from "./splitAnsicht";
import { unterbrettAnsicht } from "./unterbrettAnsicht";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { GRUND_DUNKEL, GRUND_HELL } from "../einstellungen/darstellung";
import type { BrettStand } from "../../../typen/BrettStand";
import type { PlanStand } from "../../../typen/PlanStand";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === "loesungsblatt_lesen") return beispiel();
    if (cmd === "loesungsblatt_naechste_stufe") return [];
    if (cmd === "tutor_lektion_stand") return uebungPlan();
    return null;
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

function uebungPlan(): PlanStand {
  return {
    plan: "P-3507",
    ablauf: "uebung",
    fertig: false,
    selbst: true,
    theorie: [
      {
        titel: "Koinzidenz-Satz",
        stand: "besucht",
        teile: [],
        weg: {
          nummer: "T1",
          zustand: "fertig",
          hauptkachel: "TH1",
          nebenkacheln: [],
          platz: [0, 0, 20, 12],
        },
      },
      {
        titel: "Fourier-Regel",
        stand: "aktuell",
        teile: [],
        weg: {
          nummer: "T2",
          zustand: "aktuell",
          hauptkachel: "TH2",
          nebenkacheln: [],
          platz: [0, 14, 20, 12],
        },
      },
    ],
    schritte: [
      { titel: "Aufgabe 1", stand: "aktuell", teile: [], kacheln: ["LB1", "A1_HINWEIS"] },
      { titel: "Aufgabe 2", stand: "besucht", teile: [], kacheln: ["LB2"] },
    ],
  };
}

function beispielBrett(id = "B-3507"): BrettStand {
  return {
    id,
    titel: "Übungsblatt 4",
    elemente: [
      {
        id: "TH1",
        wer: "tutor",
        art: "text",
        x: 2,
        y: 2,
        text: "Koinzidenz: Zwei Signale fallen im selben Zeitfenster zusammen.",
      },
      {
        id: "TH2",
        wer: "tutor",
        art: "formel",
        x: 2,
        y: 14,
        formel: "F(\\omega) = \\int f(t) e^{-i\\omega t}\\,dt",
      },
      {
        id: "A1_HINWEIS",
        wer: "tutor",
        art: "text",
        x: 24,
        y: 2,
        text: "Hinweis zu Aufgabe 1: Nutze den Koinzidenz-Satz.",
      },
      {
        id: "LB1",
        wer: "tutor",
        art: "loesungsblatt",
        ziel: "lb-3507-1",
        aufgabe: "1",
        titel: "Aufgabe 1",
        x: 30,
        y: 2,
        b: 60,
        h: 85,
      },
      {
        id: "LB2",
        wer: "tutor",
        art: "loesungsblatt",
        ziel: "lb-3507-2",
        aufgabe: "2",
        titel: "Aufgabe 2",
        x: 100,
        y: 2,
        b: 60,
        h: 85,
      },
      {
        id: "ICH1",
        wer: "ich",
        art: "text",
        x: 32,
        y: 92,
        text: "Eigene Randnotiz",
      },
    ],
    fremde: [],
    verbindungen: [],
    schritte: [],
    gemeldet: [],
  };
}

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");

function hexZuRgb(hex: string): [number, number, number] {
  const sauber = hex.replace("#", "").trim();
  const voll = sauber.length === 3 ? sauber.split("").map((c) => c + c).join("") : sauber.slice(0, 6);
  const num = parseInt(voll, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminanz([r, g, b]: [number, number, number]): number {
  const norm = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return norm[0] * 0.2126 + norm[1] * 0.7152 + norm[2] * 0.0722;
}

function kontrastVerhaeltnis(c1: [number, number, number], c2: [number, number, number]): number {
  const l1 = relativeLuminanz(c1);
  const l2 = relativeLuminanz(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parseTokenBlock(cssText: string, selectorPattern: RegExp): Record<string, string> {
  const match = cssText.match(selectorPattern);
  const tokens: Record<string, string> = {};
  if (!match) return tokens;
  const re = /(--[\w-]+):\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(match[1])) !== null) tokens[m[1]] = m[2].trim();
  return tokens;
}

function aufloesenZuHex(wert: string, tokens: Record<string, string>, tiefe = 0): string {
  if (tiefe > 8) throw new Error(`Zyklische Token-Referenz: ${wert}`);
  const sauber = wert.trim();
  if (sauber.startsWith("#")) return sauber;
  const m = sauber.match(/^var\((--[\w-]+)\)$/);
  if (!m) throw new Error(`Nicht aufloesbarer Farbwert: ${wert}`);
  const ziel = tokens[m[1]];
  if (!ziel) throw new Error(`Unbekanntes Token: ${m[1]}`);
  return aufloesenZuHex(ziel, tokens, tiefe + 1);
}

describe("Karte 3507: Unter-Whiteboards pro Aufgabe & semantische Kachel-Farben", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    localStorage.clear();
    splitAnsicht.zuruecksetzen();
    unterbrettAnsicht.zuruecksetzen();
    plan.leere();
    setzeAppSprache("de");
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    splitAnsicht.zuruecksetzen();
    unterbrettAnsicht.zuruecksetzen();
    plan.leere();
    setzeAppSprache("de");
    vi.restoreAllMocks();
  });

  it("1. switches from main board into a task sub-whiteboard, switches between tasks, and returns in 1 click without data loss", async () => {
    await plan.lies("B-3507");
    await act(async () => {
      root.render(<BrettFlaeche stand={beispielBrett()} />);
    });

    const kachelIds = () =>
      [...box.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);

    // Main board shows all tiles (theory + both tasks + step hint + learner note)
    expect(box.querySelector(".brett")?.getAttribute("data-unterbrett")).toBeNull();
    expect(kachelIds()).toEqual(expect.arrayContaining(["TH1", "TH2", "A1_HINWEIS", "LB1", "LB2", "ICH1"]));

    const leiste = box.querySelector<HTMLElement>('[data-testid="wb-unterbrett-leiste"]')!;
    expect(leiste).not.toBeNull();
    expect(leiste.dataset.modus).toBe("hauptbrett");

    // Enter Aufgabe 1 sub-whiteboard
    const chip1 = box.querySelector<HTMLButtonElement>('[data-testid="unterbrett-chip-LB1"]')!;
    expect(chip1.title).toContain("Unter-Whiteboard");
    await act(async () => chip1.click());

    expect(box.querySelector(".brett")?.getAttribute("data-unterbrett")).toBe("LB1");
    expect(box.querySelector<HTMLElement>('[data-testid="wb-unterbrett-leiste"]')?.dataset.modus).toBe("unterbrett");
    expect(box.querySelector('[data-testid="unterbrett-aktiv-badge"]')?.textContent).toBe("Aufgabe 1");
    // Only Aufgabe 1 + its step hint + learner note are visible; other task & unpinned theory are hidden
    expect(kachelIds()).toEqual(expect.arrayContaining(["LB1", "A1_HINWEIS", "ICH1"]));
    expect(kachelIds()).not.toContain("LB2");
    expect(kachelIds()).not.toContain("TH1");
    expect(kachelIds()).not.toContain("TH2");

    // English breadcrumb labels & tooltips
    await act(async () => setzeAppSprache("en"));
    const zurueck = box.querySelector<HTMLButtonElement>('[data-testid="unterbrett-zurueck"]')!;
    expect(zurueck.textContent).toContain("Main board");
    expect(zurueck.title).toContain("Back to main board");

    // Switch directly to Aufgabe 2 sub-whiteboard
    const chip2 = box.querySelector<HTMLButtonElement>('[data-testid="unterbrett-chip-LB2"]')!;
    await act(async () => chip2.click());
    expect(box.querySelector(".brett")?.getAttribute("data-unterbrett")).toBe("LB2");
    expect(kachelIds()).toEqual(expect.arrayContaining(["LB2", "ICH1"]));
    expect(kachelIds()).not.toContain("LB1");
    expect(kachelIds()).not.toContain("A1_HINWEIS");

    // 1-click return to main board restores all tiles without data loss
    await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="unterbrett-zurueck"]')!.click());
    expect(box.querySelector(".brett")?.getAttribute("data-unterbrett")).toBeNull();
    expect(kachelIds()).toEqual(expect.arrayContaining(["TH1", "TH2", "A1_HINWEIS", "LB1", "LB2", "ICH1"]));
  });

  it("2. keeps pinned main-board theory visible inside a task sub-whiteboard and syncs with 2-column split view", async () => {
    await plan.lies("B-3507");
    splitAnsicht.pinneTheorie("TH1", "B-3507");
    unterbrettAnsicht.oeffne("B-3507", "LB2");

    await act(async () => {
      root.render(<BrettFlaeche stand={beispielBrett()} />);
    });

    const kachelIds = () =>
      [...box.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);

    // Pinned theory TH1 stays visible inside LB2 sub-whiteboard; unpinned TH2 and LB1 stay hidden
    expect(kachelIds()).toEqual(expect.arrayContaining(["LB2", "TH1", "ICH1"]));
    expect(kachelIds()).not.toContain("TH2");
    expect(kachelIds()).not.toContain("LB1");
    const theorieBadge = box.querySelector<HTMLButtonElement>('[data-testid="unterbrett-theorie-badge"]')!;
    expect(theorieBadge).not.toBeNull();
    expect(theorieBadge.textContent).toContain("Koinzidenz-Satz");

    // Activate 2-column split: right column syncs to LB2 and left column keeps pinned theory card
    await act(async () => splitAnsicht.oeffne("loesungsblatt"));
    expect(box.querySelector('[data-testid="split-theorie-karte"]')?.textContent).toContain("Koinzidenz-Satz");
    const select = box.querySelector<HTMLSelectElement>(".wb-split-blatt-wahl")!;
    expect(select.value).toBe("LB2");
  });

  it("3. isolates sub-whiteboard focus per board on board switch and launches directly from Loesungsblatt tile menu", async () => {
    unterbrettAnsicht.oeffne("B-3507", "LB1");
    await act(async () => {
      root.render(<BrettFlaeche stand={beispielBrett("B-ANDERES")} />);
    });

    // Sub-board state from B-3507 must not leak onto B-ANDERES even with identical tile ID LB1
    expect(box.querySelector(".brett")?.getAttribute("data-unterbrett")).toBeNull();
    const kachelIds = [...box.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
    expect(kachelIds).toEqual(expect.arrayContaining(["TH1", "TH2", "LB1", "LB2"]));

    // Direct toggle from Loesungsblatt tile menu
    unterbrettAnsicht.zuruecksetzen();
    await act(async () => {
      root.render(
        <LoesungsblattKachel
          el={{ id: "LB-MENU", art: "loesungsblatt", ziel: "lb-menu", aufgabe: "1", x: 0, y: 0, b: 80, h: 113 }}
          style={{ left: 0, top: 0, width: 800 }}
        />,
      );
    });
    await vi.waitFor(() => expect(box.querySelector('[data-testid="lb-unterbrett-knopf"]')).not.toBeNull());

    const knopf = box.querySelector<HTMLButtonElement>('[data-testid="lb-unterbrett-knopf"]')!;
    expect(knopf.getAttribute("aria-pressed")).toBe("false");
    await act(async () => knopf.click());
    expect(unterbrettAnsicht.zustand().aufgabeId).toBe("LB-MENU");
    expect(knopf.getAttribute("aria-pressed")).toBe("true");
    await act(async () => knopf.click());
    expect(unterbrettAnsicht.zustand().aufgabeId).toBeNull();
  });

  it("4. verifies all 5 semantic tile accents and 6 solution-sheet accents across all 8 themes (WCAG AA >= 4.5:1, no yellow, scoped PDF export + UI-Geometrie guards)", () => {
    const tokensCss = lies("../design/tokens.css");
    const splitCss = lies("./split-ansicht.css");
    const tutorCss = lies("../tutor/tutor-seite.css");

    // Parse all 8 themes (3 light + 5 dark) + semantic :root block
    const hellBasis = {
      ...parseTokenBlock(tokensCss, /:root\s*\{([^}]+)\}/),
      ...parseTokenBlock(tokensCss, /--kachel-akzent-theorie:[\s\S]*?\}/),
    };
    // Extract the second :root block containing --farbe-* and --kachel-akzent-*
    const rootBloecke = [...tokensCss.matchAll(/:root\s*\{([^}]+)\}/g)];
    const semantikRoot: Record<string, string> = {};
    for (const b of rootBloecke) Object.assign(semantikRoot, parseTokenBlock(`:root {${b[1]}}`, /:root\s*\{([^}]+)\}/));
    const hell = { ...hellBasis, ...semantikRoot };
    const dunkel = { ...hell, ...parseTokenBlock(tokensCss, /:root\[data-theme="dunkel"\]\s*\{([^}]+)\}/) };

    const welten: Record<string, Record<string, string>> = {};
    for (const g of GRUND_HELL) {
      welten[`hell/${g.id}`] =
        g.id === "papier"
          ? hell
          : {
              ...hell,
              ...parseTokenBlock(
                tokensCss,
                new RegExp(`:root\\[data-theme="hell"\\]\\[data-grund-hell="${g.id}"\\]\\s*\\{([^}]+)\\}`),
              ),
            };
    }
    for (const g of GRUND_DUNKEL) {
      welten[`dunkel/${g.id}`] =
        g.id === "graphit"
          ? dunkel
          : {
              ...dunkel,
              ...parseTokenBlock(
                tokensCss,
                new RegExp(`:root\\[data-theme="dunkel"\\]\\[data-grund-dunkel="${g.id}"\\]\\s*\\{([^}]+)\\}`),
              ),
            };
    }
    expect(Object.keys(welten)).toHaveLength(8);

    const alleAkzente = [
      "--kachel-akzent-theorie",
      "--kachel-akzent-aufgabe",
      "--kachel-akzent-applet",
      "--kachel-akzent-formel",
      "--kachel-akzent-schreibblatt",
      "--lb-akzent-angabe",
      "--lb-akzent-gegeben",
      "--lb-akzent-gesucht",
      "--lb-akzent-schritt",
      "--lb-akzent-ergebnis",
      "--lb-akzent-notiz",
    ];

    // Both scoped theme blocks (for PDF export / nested light/dark surfaces) re-declare all semantic accents
    const hellScoped = tokensCss.match(/\[data-theme="hell"\]:not\(:root\)\s*\{([^}]+)\}/)?.[1] ?? "";
    const dunkelScoped = tokensCss.match(/\[data-theme="dunkel"\]:not\(:root\)\s*\{([^}]+)\}/)?.[1] ?? "";
    for (const token of alleAkzente) {
      expect(hellScoped, `[data-theme="hell"]:not(:root) has ${token}`).toContain(`${token}:`);
      expect(dunkelScoped, `[data-theme="dunkel"]:not(:root) has ${token}`).toContain(`${token}:`);
      // Never bright yellow
      expect(hell[token]).not.toContain("--sk-gelb");
      expect(hell[token]).not.toContain("--pdf-marke");
    }

    // Every semantic accent holds WCAG AA (>= 4.5:1) on --paper, --sheet, --faint in all 8 themes
    for (const [welt, tok] of Object.entries(welten)) {
      for (const akzent of alleAkzente) {
        const fgHex = aufloesenZuHex(tok[akzent], tok);
        expect(fgHex.toLowerCase()).not.toBe("#ffd400");
        for (const flaeche of ["--paper", "--sheet", "--faint"] as const) {
          const bgHex = aufloesenZuHex(tok[flaeche], tok);
          const ratio = kontrastVerhaeltnis(hexZuRgb(bgHex), hexZuRgb(fgHex));
          expect(ratio, `${welt}: ${akzent} (${fgHex}) auf ${flaeche} (${bgHex})`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }

    // Sub-whiteboard CSS uses semantic tokens, no raw hex, respects reduced motion & 28px touch targets
    expect(splitCss).toContain("--kachel-akzent-aufgabe");
    expect(splitCss).toContain("--kachel-akzent-theorie");
    expect(splitCss).toContain("--farbe-aufgabe-soft");
    expect(splitCss).toContain("--farbe-skript-soft");
    expect(splitCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(splitCss).toContain(":root[data-anim=\"aus\"]");
    expect(tutorCss).toMatch(/@container wb-kopf \(max-width: 520px\)[\s\S]*?\.wb-kopf-name\s*\{[^}]*min-width:\s*var\(--knopf-h-klein\);/);
  });

  it("5. clears hidden-tile selection bars and renders no ghost raster/rechenrahmen frames inside a task sub-whiteboard", async () => {
    const standMitRahmen: BrettStand = {
      ...beispielBrett(),
      elemente: [
        {
          id: "TH1",
          wer: "tutor",
          art: "text",
          x: 2,
          y: 2,
          text: "Theorie im Raster",
          raster: "Theorie-Raster",
          rechenrahmen: "Theorie-Rechnung",
        } as BrettStand["elemente"][number],
        {
          id: "LB1",
          wer: "tutor",
          art: "loesungsblatt",
          ziel: "lb-3507-1",
          aufgabe: "1",
          titel: "Aufgabe 1",
          x: 30,
          y: 2,
          b: 60,
          h: 85,
        },
      ],
    };

    await act(async () => {
      root.render(<BrettFlaeche stand={standMitRahmen} aendern={async () => {}} />);
    });

    // Click TH1 on main board to select it
    const th1 = box.querySelector<HTMLElement>('[data-id="TH1"]')!;
    expect(th1).not.toBeNull();
    await act(async () => {
      th1.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0, clientX: 10, clientY: 10 }));
      th1.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, button: 0, clientX: 10, clientY: 10 }));
    });

    // Switch to LB1 sub-whiteboard: TH1 is hidden, so neither its tile bar nor any ghost frames may render
    await act(async () => unterbrettAnsicht.oeffne("B-3507", "LB1"));
    expect(box.querySelector('[data-id="TH1"]')).toBeNull();
    expect(box.querySelector(".kachel-leiste")).toBeNull();
    expect(box.querySelector(".brett-raster-rahmen")).toBeNull();
    expect(box.querySelector(".brett-rechenrahmen-box")).toBeNull();
  });
});
