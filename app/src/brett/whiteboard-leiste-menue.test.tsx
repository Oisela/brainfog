// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { chat } from "./chat";
import { plan } from "./lektion";
import { tutorBrett } from "./seite";
import { PunkteUebersicht } from "./PunkteLeiste";
import { WhiteboardKopf } from "./Uebersicht";
import { LoesungsblattKachel } from "./kacheln/Loesungsblatt";
import { beispiel } from "./kacheln/loesungsblatt.beispiel";
import { fuelle } from "../design/steckplatz";
import { HansLeiste } from "../tutor/frei/HansLeiste";
import { freiSteuerung, type FreiZustand } from "../tutor/frei/steuerung";
import type { PlanStand } from "../../../typen/PlanStand";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function uebungPlan(): PlanStand {
  return {
    plan: "P-3505",
    ablauf: "uebung",
    fertig: false,
    selbst: true,
    theorie: [
      {
        titel: "Koinzidenz",
        stand: "besucht",
        teile: [],
        weg: { hauptkachel: "TH1", ab: 0, bis: 1 } as PlanStand["theorie"] extends Array<infer T> ? T extends { weg?: infer W } ? W : never : never,
      },
    ],
    schritte: [
      { titel: "Aufgabe 1", stand: "aktuell", teile: [{ titel: "a", stand: "aktuell", teile: [] }], kacheln: ["K1"] },
      { titel: "Aufgabe 2", stand: "kommend", teile: [], kacheln: [] },
    ],
  };
}

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === "loesungsblatt_lesen") return beispiel();
    if (cmd === "tutor_lektion_stand") {
      return {
        plan: "P-LEK-3505",
        ablauf: "lektion",
        fertig: false,
        schritte: [
          { titel: "Einstieg", stand: "besucht", teile: [] },
          { titel: "Interferenz", stand: "aktuell", teile: [] },
          { titel: "Fazit", stand: "kommend", teile: [] },
        ],
      };
    }
    if (cmd === "whiteboards_liste") return [];
    if (cmd === "sitzung_aktuell") return null;
    if (cmd === "pruefung_aktiv") return null;
    return null;
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");

describe("Karte 3505: Einheitliche Top-Leiste, 1 Kachel-Menü & schlanker Tutor-Chat am Whiteboard", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    localStorage.clear();
    tutorBrett.setze(null);
    plan.leere();
    chat.setze({ satz: null, spielt: null, weiter: null, seitenast: null, angehalten: false, halt: false });
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    tutorBrett.setze(null);
    plan.leere();
    chat.setze({ satz: null, spielt: null, weiter: null, seitenast: null, angehalten: false, halt: false });
    vi.restoreAllMocks();
  });

  it("1. unifies Fragen, Theorie and Übung progress inside a single .wb-kopf without a stacked bar or duplicate title", async () => {
    const wegMarke = fuelle("marke", () => (
      <>
        <span className="plan-marke" data-testid="test-fragen-marke">Fragen 1/2</span>
        <span className="plan-marke" data-testid="test-uebung-marke">Anfang allein</span>
      </>
    ));
    tutorBrett.setze({ art: "brett", brett: "B-3505", titel: "Blatt 5" }, { ablauf: "uebung" });
    try {
      await act(async () => {
        root.render(
          <section className="tutor-whiteboard mit-plan">
            <WhiteboardKopf
              plan={<PunkteUebersicht stand={uebungPlan()} titel="Blatt 5" cortex="Optik" brett="B-3505" imKopf />}
            />
          </section>,
        );
      });

      const kopf = box.querySelector(".wb-kopf")!;
      const planEl = kopf.querySelector<HTMLElement>('[data-testid="plan-uebersicht"]')!;
      expect(planEl).not.toBeNull();
      expect(planEl.classList.contains("im-kopf")).toBe(true);
      // No duplicate title/Cortex inside the inline plan; `.wb-kopf-name` carries it once.
      expect(planEl.querySelector(".plan-ort")).toBeNull();
      expect(kopf.querySelector(".wb-kopf-name")?.textContent).toBe("Blatt 5");
      // Theory, tasks, questions and exercise chips live together in the unified bar.
      expect(planEl.querySelector(".plan-schritt-theorie")).not.toBeNull();
      expect(planEl.querySelectorAll("button.plan-schritt")).toHaveLength(3);
      expect(planEl.querySelector('[data-testid="test-fragen-marke"]')).not.toBeNull();
      expect(planEl.querySelector('[data-testid="test-uebung-marke"]')).not.toBeNull();
      // Inline mode does not shift the whiteboard down via --plan-h.
      const seite = box.querySelector<HTMLElement>(".tutor-whiteboard")!;
      expect(seite.style.getPropertyValue("--plan-h")).toBe("");

      const lektionCss = lies("./lektion.css");
      const tutorCss = lies("../tutor/tutor-seite.css");
      expect(lektionCss).toMatch(/\.tutor-whiteboard\.mit-plan:has\(>\s*\.wb-kopf\s+\.plan-uebersicht\.im-kopf\)\s*\{[^}]*top:\s*0;/);
      expect(lektionCss).toMatch(/\.plan-uebersicht\.im-kopf\s*\{[^}]*flex-wrap:\s*wrap;/);
      expect(lektionCss).toMatch(/\.plan-uebersicht\.im-kopf\s+\.plan-schritte\s*\{[^}]*flex-wrap:\s*wrap;/);
      expect(lektionCss).toMatch(/\.plan-uebersicht\.im-kopf\s+\.plan-marken\s*\{[^}]*flex-wrap:\s*wrap;/);
      expect(lektionCss).not.toMatch(/\.plan-uebersicht\.im-kopf[^{]*\{[^}]*overflow:\s*hidden/);
      expect(tutorCss).toContain(".wb-kopf:has(.plan-menue)");
      expect(tutorCss).toMatch(/\.tutor-whiteboard\s*>\s*\.wb-kopf\s*>\s*\.wb-kopf-teil:has\(\.plan-uebersicht\.im-kopf\)\s*\{[^}]*flex-wrap:\s*wrap;/);
    } finally {
      wegMarke();
    }
  });

  it("2. consolidates Dichte, Handschrift-Blatt and PDF into one Kachel-Menü and shows Nur Stift only while a Schreibblatt is open", async () => {
    await act(async () => {
      root.render(
        <LoesungsblattKachel
          el={{ id: "LB-3505", art: "loesungsblatt", ziel: "lb-3505", x: 0, y: 0, b: 80, h: 113 }}
          style={{ left: 0, top: 0, width: 800 }}
        />,
      );
    });
    await vi.waitFor(() => expect(box.querySelector('[data-testid="lb-kachel-menue"]')).not.toBeNull());

    const menue = box.querySelector<HTMLElement>('[data-testid="lb-kachel-menue"]')!;
    expect(menue.getAttribute("role")).toBe("toolbar");
    expect(menue.querySelectorAll(".lb-stilwahl > button")).toHaveLength(3);
    expect(menue.querySelector(".lb-pdf")).not.toBeNull();
    expect(box.querySelectorAll(".lb-pdf")).toHaveLength(1);

    // Default schreibort = "app": Schreibblatt is open -> Handballenschutz ("Nur Stift") is visible.
    const blattKnopf = menue.querySelector<HTMLButtonElement>(".lb-schreibblatt-knopf")!;
    expect(blattKnopf.getAttribute("aria-pressed")).toBe("true");
    expect(menue.querySelector(".lb-nur-stift")).not.toBeNull();

    // Closing the Schreibblatt hides Handballenschutz ("Nur Stift").
    await act(async () => blattKnopf.click());
    expect(blattKnopf.getAttribute("aria-pressed")).toBe("false");
    expect(menue.querySelector(".lb-nur-stift")).toBeNull();

    // Reopening the Schreibblatt shows Handballenschutz again.
    await act(async () => blattKnopf.click());
    expect(blattKnopf.getAttribute("aria-pressed")).toBe("true");
    expect(menue.querySelector(".lb-nur-stift")).not.toBeNull();
  });

  it("3. keeps Tutor chat slim on the whiteboard (no context bar, Tafel button or progress bar) while preserving settings and Seitenast return (#1370)", async () => {
    const stand: FreiZustand = {
      stand: {
        bereit: true,
        verbindung: "Test",
        grund: null,
        budget: null,
        laeuft: false,
        verlauf: [{ frage: "Was ist G1?", antwort: "Die Phasenkorrelation." }],
      },
      frage: null,
      live: "",
      zeile: null,
      hinweis: false,
      meldung: null,
      karten: [],
      vorhaben: [],
      blatt: null,
    };
    vi.spyOn(freiSteuerung, "abonniere").mockImplementation(() => () => {});
    vi.spyOn(freiSteuerung, "zustand").mockReturnValue(stand);
    vi.spyOn(freiSteuerung, "laeuft").mockReturnValue(false);
    vi.spyOn(freiSteuerung, "lade").mockResolvedValue(undefined);

    const zurueckSpy = vi.fn();
    await plan.lies("B-3505");
    tutorBrett.setze({ art: "brett", brett: "B-3505", titel: "Optik" }, { ablauf: "lektion", cortex: "Physik" });
    chat.setze({
      weiter: { titel: "Optik", frei: true, los: () => {} },
      seitenast: { brett: "B-3505", punkt: 1, zurueck: zurueckSpy },
    });

    await act(async () => {
      root.render(<HansLeiste ansicht="tutor" fach={null} blatt={null} />);
    });

    const leiste = box.querySelector<HTMLElement>('[data-testid="hans-leiste"]')!;
    expect(leiste.dataset.whiteboard).toBe("1");
    // Slim on whiteboard: no duplicate context banner, no mini-Tafel button, no redundant progress bar.
    expect(box.querySelector('[data-testid="hans-kontext-leiste"]')).toBeNull();
    expect(box.querySelector(".hans-kachel-knopf")).toBeNull();
    expect(box.querySelector(".hans-balken")).toBeNull();
    // Conversation history, settings gear, and Seitenast return button (#1370) remain intact.
    expect(box.querySelector(".tutor-verlauf")?.textContent).toContain("Die Phasenkorrelation.");
    expect(box.querySelector(".hans-zahnrad-knopf")).not.toBeNull();
    const seitenastBtn = box.querySelector<HTMLButtonElement>('[data-testid="hans-seitenast-zurueck"]')!;
    expect(seitenastBtn).not.toBeNull();
    expect(seitenastBtn.textContent).toBe("Zurück zu Schritt 2");
    await act(async () => seitenastBtn.click());
    expect(zurueckSpy).toHaveBeenCalledTimes(1);

    // On non-whiteboard views (e.g. dateien), the Tafel button stays available.
    await act(async () => {
      root.render(<HansLeiste ansicht="dateien" fach={null} blatt={null} />);
    });
    expect(box.querySelector<HTMLElement>('[data-testid="hans-leiste"]')?.dataset.whiteboard).toBeUndefined();
    expect(box.querySelector(".hans-kachel-knopf")).not.toBeNull();
    expect(vi.mocked(invoke)).toBeDefined();
  });
});
