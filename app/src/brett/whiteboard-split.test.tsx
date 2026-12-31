// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { BrettFlaeche } from "./BrettFlaeche";
import { LoesungsblattKachel } from "./kacheln/Loesungsblatt";
import { beispiel } from "./kacheln/loesungsblatt.beispiel";
import { plan } from "./lektion";
import { splitAnsicht } from "./splitAnsicht";
import { setzeNurStift } from "./stift";
import { setzeAppSprache } from "../einstellungen/appSprache";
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
    plan: "P-3506",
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
      { titel: "Aufgabe 1", stand: "aktuell", teile: [], kacheln: ["LB1"] },
    ],
  };
}

function beispielBrett(mitLoesungsblatt = true): BrettStand {
  return {
    id: "B-3506",
    titel: "Übungsblatt 3",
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
      ...(mitLoesungsblatt
        ? [
            {
              id: "LB1",
              wer: "tutor" as const,
              art: "loesungsblatt" as const,
              ziel: "lb-3506",
              aufgabe: "1",
              titel: "Aufgabe 1",
              x: 30,
              y: 2,
              b: 60,
              h: 85,
            },
          ]
        : []),
    ],
    fremde: [],
    verbindungen: [],
    schritte: [],
    gemeldet: [],
  };
}

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");

describe("Karte 3506: Whiteboard Zwei-Spalten-Split (Theorie anpinnen links, Schreib-/Lösungsblatt rechts)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    localStorage.clear();
    splitAnsicht.zuruecksetzen();
    plan.leere();
    setzeAppSprache("de");
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    splitAnsicht.zuruecksetzen();
    plan.leere();
    setzeAppSprache("de");
    vi.restoreAllMocks();
  });

  it("1. toggles two-column split mode from the unified top bar (.wb-kopf-ansicht) with DE+EN tooltips and closes cleanly", async () => {
    await act(async () => {
      root.render(
        <section className="tutor-whiteboard">
          <div className="wb-kopf">
            <div className="wb-kopf-rechts">
              <div className="wb-kopf-teil wb-kopf-ansicht" />
            </div>
          </div>
          <BrettFlaeche stand={beispielBrett()} />
        </section>,
      );
    });

    const ansicht = box.querySelector(".wb-kopf-ansicht")!;
    const schalter = ansicht.querySelector<HTMLButtonElement>('[data-testid="brett-split-schalter"]')!;
    expect(schalter).not.toBeNull();
    expect(schalter.getAttribute("aria-pressed")).toBe("false");
    expect(schalter.title).toContain("2-Spalten-Ansicht");
    expect(box.querySelector('[data-testid="wb-split-rechts"]')).toBeNull();
    expect(box.querySelector(".brett")?.getAttribute("data-split")).toBeNull();

    // Activate split mode
    await act(async () => schalter.click());
    expect(schalter.getAttribute("aria-pressed")).toBe("true");
    expect(box.querySelector(".brett")?.getAttribute("data-split")).toBe("1");
    expect(box.querySelector('[data-testid="wb-split-rechts"]')).not.toBeNull();

    // English tooltip check
    await act(async () => setzeAppSprache("en"));
    expect(schalter.title).toContain("Exit two-column split view");

    // Close split mode via right-column close button
    const schliessen = box.querySelector<HTMLButtonElement>('[data-testid="split-schliessen"]')!;
    await act(async () => schliessen.click());
    expect(schalter.getAttribute("aria-pressed")).toBe("false");
    expect(box.querySelector('[data-testid="wb-split-rechts"]')).toBeNull();
    expect(schalter.title).toContain("Two-column split view");
  });

  it("2. pins a theory tile on the left column and keeps it visible while switching right-column sheets", async () => {
    await plan.lies("B-3506");
    splitAnsicht.oeffne("schreibblatt");

    await act(async () => {
      root.render(<BrettFlaeche stand={beispielBrett()} />);
    });

    const pin1 = box.querySelector<HTMLButtonElement>('[data-testid="split-theorie-pin-TH1"]')!;
    const pin2 = box.querySelector<HTMLButtonElement>('[data-testid="split-theorie-pin-TH2"]')!;
    expect(pin1).not.toBeNull();
    expect(pin2).not.toBeNull();
    expect(pin1.getAttribute("aria-pressed")).toBe("false");
    expect(box.querySelector('[data-testid="split-theorie-karte"]')).toBeNull();

    // Pin first theory tile
    await act(async () => pin1.click());
    expect(pin1.getAttribute("aria-pressed")).toBe("true");
    const karte = box.querySelector<HTMLElement>('[data-testid="split-theorie-karte"]')!;
    expect(karte).not.toBeNull();
    expect(karte.dataset.theorieId).toBe("TH1");
    expect(karte.textContent).toContain("Koinzidenz-Satz");
    expect(karte.textContent).toContain("Zwei Signale fallen im selben Zeitfenster zusammen.");

    // Switch right column to Lösungsblatt -> pinned theory stays visible on the left
    const lbTab = box.querySelector<HTMLButtonElement>('[data-testid="split-tab-loesungsblatt"]')!;
    await act(async () => lbTab.click());
    expect(box.querySelector<HTMLElement>('[data-testid="split-theorie-karte"]')?.dataset.theorieId).toBe("TH1");

    // Switch pin to second theory tile
    await act(async () => pin2.click());
    expect(pin1.getAttribute("aria-pressed")).toBe("false");
    expect(pin2.getAttribute("aria-pressed")).toBe("true");
    expect(box.querySelector<HTMLElement>('[data-testid="split-theorie-karte"]')?.dataset.theorieId).toBe("TH2");

    // Unpin via "Lösen"
    const loesen = box.querySelector<HTMLButtonElement>('[data-testid="split-theorie-loesen"]')!;
    await act(async () => loesen.click());
    expect(box.querySelector('[data-testid="split-theorie-karte"]')).toBeNull();
  });

  it("3. switches right column exclusively between Schreibblatt and Lösungsblatt (no side-by-side crowding) and handles empty state", async () => {
    splitAnsicht.oeffne("schreibblatt");

    await act(async () => {
      root.render(<BrettFlaeche stand={beispielBrett(true)} />);
    });

    const schreibTab = box.querySelector<HTMLButtonElement>('[data-testid="split-tab-schreibblatt"]')!;
    const lbTab = box.querySelector<HTMLButtonElement>('[data-testid="split-tab-loesungsblatt"]')!;

    // Default: Schreibblatt active, Lösungsblatt not mounted simultaneously
    expect(schreibTab.getAttribute("aria-selected")).toBe("true");
    expect(lbTab.getAttribute("aria-selected")).toBe("false");
    expect(box.querySelector('[data-testid="split-schreibblatt-ansicht"]')).not.toBeNull();
    expect(box.querySelector('[data-testid="split-loesungsblatt-ansicht"]')).toBeNull();
    expect(box.querySelector('[data-testid="split-nur-stift"]')).not.toBeNull();

    // Switch to Lösungsblatt: Schreibblatt hidden, Lösungsblatt mounted in imSplit mode without duplicate scratchpad
    await act(async () => lbTab.click());
    await vi.waitFor(() =>
      expect(box.querySelector('[data-testid="split-loesungsblatt-ansicht"] .brett-loesungsblatt.im-split')).not.toBeNull(),
    );
    expect(schreibTab.getAttribute("aria-selected")).toBe("false");
    expect(lbTab.getAttribute("aria-selected")).toBe("true");
    expect(box.querySelector('[data-testid="split-schreibblatt-ansicht"]')).toBeNull();
    expect(box.querySelector('[data-testid="split-nur-stift"]')).toBeNull();
    expect(box.querySelector('[data-testid="split-loesungsblatt-ansicht"] .lb-schreibblatt-knopf')).toBeNull();

    // Switch back to Schreibblatt
    await act(async () => schreibTab.click());
    expect(box.querySelector('[data-testid="split-schreibblatt-ansicht"]')).not.toBeNull();
    expect(box.querySelector('[data-testid="split-loesungsblatt-ansicht"]')).toBeNull();

    // Board without a solution sheet shows a clean empty state on Lösungsblatt tab
    await act(async () => {
      root.render(<BrettFlaeche stand={beispielBrett(false)} />);
    });
    await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="split-tab-loesungsblatt"]')!.click());
    expect(box.querySelector('[data-testid="split-loesungsblatt-leer"]')).not.toBeNull();
  });

  it("4. launches split view directly from Loesungsblatt tile menu and obeys responsive + design-token CSS rules", async () => {
    await act(async () => {
      root.render(
        <LoesungsblattKachel
          el={{ id: "LB-1", art: "loesungsblatt", ziel: "lb-3506", aufgabe: "1", x: 0, y: 0, b: 80, h: 113 }}
          style={{ left: 0, top: 0, width: 800 }}
        />,
      );
    });
    await vi.waitFor(() => expect(box.querySelector('[data-testid="lb-split-knopf"]')).not.toBeNull());

    const splitKnopf = box.querySelector<HTMLButtonElement>('[data-testid="lb-split-knopf"]')!;
    await act(async () => splitKnopf.click());
    expect(splitAnsicht.zustand().modus).toBe("split");

    const css = lies("./split-ansicht.css");
    // Two-column grid on wide screens, stacking below 1024px (e.g. 800x720) without overflow
    expect(css).toMatch(/\.brett\.brett-split-aktiv\s*\{[^}]*display:\s*grid;/);
    expect(css).toMatch(/grid-template-columns:\s*minmax\(0,\s*46fr\)\s+minmax\(0,\s*54fr\);/);
    expect(css).toMatch(/@media\s*\(max-width:\s*1023px\)/);
    expect(css).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\);/);
    // Respects reduced/disabled animations and uses no raw hex colors
    expect(css).toContain(':root[data-anim="aus"]');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);

    // Narrow .wb-kopf (e.g. 1024px with PDF + Tutor open) stacks rows and allows .brett-steuerung to wrap without clipping
    const tutorCss = lies("../tutor/tutor-seite.css");
    const brettCss = lies("./brett.css");
    expect(tutorCss).toContain("@container wb-kopf (max-width: 440px)");
    expect(brettCss).toMatch(/\.brett-steuerung\s*\{[^}]*flex-wrap:\s*wrap;/);
  });

  it("5. keeps touch interactive and preserves .im-split during loading in split solution sheet, and scopes theory pins per board", async () => {
    setzeNurStift(true);
    try {
      // Loading state preserves .im-split
      vi.mocked(invoke).mockImplementationOnce(() => new Promise(() => {}));
      await act(async () => {
        root.render(
          <LoesungsblattKachel
            el={{ id: "LB-LOAD", art: "loesungsblatt", ziel: "lb-pending", aufgabe: "1", x: 0, y: 0, b: 80, h: 113 }}
            style={{}}
            imSplit
          />,
        );
      });
      const ladend = box.querySelector<HTMLElement>(".brett-loesungsblatt")!;
      expect(ladend).not.toBeNull();
      expect(ladend.classList.contains("im-split")).toBe(true);
      expect(ladend.getAttribute("aria-busy")).toBe("true");

      // Loaded imSplit sheet never blocks touch events even when palm rejection ("nurStift") is on
      await act(async () => {
        root.render(
          <LoesungsblattKachel
            el={{ id: "LB-TOUCH", art: "loesungsblatt", ziel: "lb-3506", aufgabe: "1", x: 0, y: 0, b: 80, h: 113 }}
            style={{}}
            imSplit
          />,
        );
      });
      await vi.waitFor(() => expect(box.querySelector(".brett-loesungsblatt.im-split .lb-kopf")).not.toBeNull());
      const blattEl = box.querySelector<HTMLElement>(".brett-loesungsblatt.im-split")!;
      const touchEvt = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch" });
      act(() => {
        blattEl.dispatchEvent(touchEvt);
      });
      expect(touchEvt.defaultPrevented).toBe(false);

      // Theory pin on board A does not leak onto board B even if both have a tile with ID TH1
      splitAnsicht.oeffne("schreibblatt");
      splitAnsicht.pinneTheorie("TH1", "B-3506");
      await act(async () => {
        root.render(<BrettFlaeche stand={{ ...beispielBrett(), id: "B-ANDERES" }} />);
      });
      expect(box.querySelector('[data-testid="split-theorie-karte"]')).toBeNull();
    } finally {
      setzeNurStift(false);
    }
  });
});
