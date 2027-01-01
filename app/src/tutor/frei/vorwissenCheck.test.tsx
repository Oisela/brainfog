// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { plan } from "../../brett/lektion";
import { tutorBrett } from "../../brett/seite";
import { setzeAppSprache } from "../../einstellungen/appSprache";
import { hoereTutorAnfragen, setzeTutorAnfragenZurueck } from "../anfrage";
import { VorwissenCheckImTutor } from "./VorwissenCheck";
import {
  auswertenNachricht,
  extrahiereVorwissenCheck,
  freiVorwissenCheck,
  ohneCheckNachricht,
  type FreiVorwissenCheck,
} from "./vorwissenCheck.logik";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ruf = vi.mocked(invoke);
let root: Root;
let wo: HTMLDivElement;

const BEISPIEL_CHECK: FreiVorwissenCheck = {
  thema: "Maxwell-Gleichungen",
  stichprobe: {
    konzept: "Divergenz",
    frage: "Was bedeutet div E = 0 in einem Gebiet?",
    optionen: ["Keine freien Ladungen dort", "Feld ist überall null", "Feld zeigt radial weg"],
    richtig: 0,
  },
  grundlagen: [
    {
      konzept: "Flächenintegral",
      frage: "Was summiert ein Flussintegral über eine Fläche?",
      optionen: ["Komponente senkrecht zur Fläche", "Komponente parallel zur Fläche"],
      richtig: 0,
    },
    {
      konzept: "Rotation",
      frage: "Was misst rot E lokal?",
      optionen: ["Wirbelstärke des Feldes", "Quellstärke des Feldes"],
      richtig: 0,
    },
  ],
};

async function zeige(el: ReactElement) {
  await act(async () => root.render(el));
  await act(async () => {});
}

beforeEach(() => {
  ruf.mockReset();
  ruf.mockResolvedValue(null);
  setzeAppSprache("de");
  setzeTutorAnfragenZurueck();
  freiVorwissenCheck.schliesse();
  tutorBrett.setze(null);
  plan.leere();
  wo = document.createElement("div");
  document.body.append(wo);
  root = createRoot(wo);
});

afterEach(() => {
  act(() => root.unmount());
  wo.remove();
  freiVorwissenCheck.schliesse();
  tutorBrett.setze(null);
  plan.leere();
  setzeTutorAnfragenZurueck();
  setzeAppSprache("de");
});

describe("Freier Tutor Vorwissen-Check (Karte 3523)", () => {
  it("parses valid 2-part checks and rejects dummy rows or wrong counts", () => {
    const gueltig = `Kurzer Einstieg.\n\n\`\`\`vorwissen-check\n${JSON.stringify(BEISPIEL_CHECK)}\n\`\`\``;
    expect(extrahiereVorwissenCheck(gueltig)).toEqual(BEISPIEL_CHECK);

    const ohneStichprobe = {
      thema: "Lagrange-Formalismus",
      grundlagen: BEISPIEL_CHECK.grundlagen,
    };
    expect(
      extrahiereVorwissenCheck(`\`\`\`vorwissen-check\n${JSON.stringify(ohneStichprobe)}\n\`\`\``),
    ).toEqual(ohneStichprobe);

    const dummyZeile = {
      thema: "Maxwell-Gleichungen",
      grundlagen: [
        { konzept: "maxwell-gleichungen", frage: "Kennst du das?", optionen: ["Ja", "Nein"], richtig: 0 },
        BEISPIEL_CHECK.grundlagen[1],
      ],
    };
    expect(
      extrahiereVorwissenCheck(`\`\`\`vorwissen-check\n${JSON.stringify(dummyZeile)}\n\`\`\``),
    ).toBeNull();

    const nurEineGrundlage = {
      thema: "Maxwell-Gleichungen",
      grundlagen: [BEISPIEL_CHECK.grundlagen[0]],
    };
    expect(
      extrahiereVorwissenCheck(`\`\`\`vorwissen-check\n${JSON.stringify(nurEineGrundlage)}\n\`\`\``),
    ).toBeNull();
  });

  it("renders 2-part check with honest chips and sends structured evaluation on submit", async () => {
    const gesendet: string[] = [];
    const aus = hoereTutorAnfragen((a) => {
      gesendet.push(a.text);
    });
    try {
      freiVorwissenCheck.setze(BEISPIEL_CHECK);
      await zeige(<VorwissenCheckImTutor ansicht="tutor" />);

      const box = wo.querySelector("[data-testid=frei-vorwissen-check]");
      expect(box).not.toBeNull();
      expect(wo.querySelector("[data-testid=vw-check-stichprobe]")?.textContent).toContain("Divergenz");
      expect(wo.querySelector("[data-testid=vw-check-stichprobe]")?.textContent).toContain("Gerade unsicher");
      expect(wo.querySelectorAll("[data-testid^=vw-check-grundlage-]")).toHaveLength(2);
      expect(wo.querySelector("[data-testid=vw-check-grundlagen]")?.textContent).toContain("Kurz auffrischen");

      // Pick: spot check wrong, prerequisite 0 right, prerequisite 1 "Kurz auffrischen".
      const stichChips = wo.querySelectorAll<HTMLButtonElement>("[data-testid=vw-check-stichprobe] .vw-check-chip");
      await act(async () => stichChips[1].click());
      const g0Chips = wo.querySelectorAll<HTMLButtonElement>("[data-testid=vw-check-grundlage-0] .vw-check-chip");
      await act(async () => g0Chips[0].click());
      const g1Chips = wo.querySelectorAll<HTMLButtonElement>("[data-testid=vw-check-grundlage-1] .vw-check-chip");
      await act(async () => g1Chips[2].click());

      await act(async () => {
        wo.querySelector<HTMLButtonElement>("[data-testid=vw-check-auswerten]")!.click();
      });

      expect(freiVorwissenCheck.zustand()).toBeNull();
      expect(gesendet).toHaveLength(1);
      expect(gesendet[0]).toContain("[Vorwissen-Check · Maxwell-Gleichungen]");
      expect(gesendet[0]).toContain("Sitzt (überspringen): Flächenintegral.");
      expect(gesendet[0]).toContain("Divergenz (Stichprobe verpatzt");
      expect(gesendet[0]).toContain("Rotation (kurz auffrischen gewünscht)");
    } finally {
      aus();
    }
  });

  it("closes immediately and starts straight into the topic on 'Ohne Check direkt loslegen'", async () => {
    const gesendet: string[] = [];
    const aus = hoereTutorAnfragen((a) => {
      gesendet.push(a.text);
    });
    try {
      freiVorwissenCheck.setze(BEISPIEL_CHECK);
      await zeige(<VorwissenCheckImTutor ansicht="tutor" />);

      await act(async () => {
        wo.querySelector<HTMLButtonElement>("[data-testid=vw-check-ohne]")!.click();
      });

      expect(freiVorwissenCheck.zustand()).toBeNull();
      expect(gesendet).toEqual([ohneCheckNachricht("Maxwell-Gleichungen", "de")]);
    } finally {
      aus();
    }
  });

  it("never renders during a running prepared lesson", async () => {
    ruf.mockImplementation(async (cmd) =>
      cmd === "tutor_lektion_stand"
        ? {
            plan: "P1",
            ablauf: "lektion",
            schritte: [],
            fertig: false,
            selbst: false,
          }
        : null,
    );
    tutorBrett.setze({ brett: "B1" } as never);
    await act(async () => {
      await plan.lies("B1");
    });
    freiVorwissenCheck.setze(BEISPIEL_CHECK);
    await zeige(<VorwissenCheckImTutor ansicht="tutor" />);

    expect(wo.querySelector("[data-testid=frei-vorwissen-check]")).toBeNull();
  });

  it("renders completely in English and formats English evaluation messages", async () => {
    setzeAppSprache("en");
    freiVorwissenCheck.setze(BEISPIEL_CHECK);
    await zeige(<VorwissenCheckImTutor ansicht="tutor" />);

    const box = wo.querySelector("[data-testid=frei-vorwissen-check]")!;
    expect(box.textContent).toContain("Prior-knowledge check");
    expect(box.textContent).toContain("Unsure right now");
    expect(box.textContent).toContain("Quick refresher");
    expect(box.textContent).toContain("Check & start right");
    expect(box.textContent).toContain("Start without check");

    const msg = auswertenNachricht(
      BEISPIEL_CHECK,
      { stichprobe: 0, grundlagen: [0, 0] },
      "en",
    );
    expect(msg).toContain("[Prior-knowledge check · Maxwell-Gleichungen]");
    expect(msg).toContain("Everything passed");
  });

  it("keeps flush Weg A bottom-bar layout, 2-col desktop, and 1-col <= 900px / .hans-seite rules", () => {
    const checkCss = readFileSync("src/tutor/frei/vorwissen-check.css", "utf8");
    const hansLeisteCss = readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
    const tutorSeiteCss = readFileSync("src/tutor/tutor-seite.css", "utf8");

    expect(checkCss).toMatch(
      /\.hans-unten:not\(\.hans-seite\)\s*>\s*\.vw-check\s*\{[^}]*width:\s*min\(100%,\s*1040px\);[^}]*box-sizing:\s*border-box;[^}]*margin:\s*0;[^}]*border-bottom:\s*0;[^}]*border-radius:\s*var\(--r-md\)\s+var\(--r-md\)\s+0\s+0;/,
    );
    expect(checkCss).toMatch(
      /@media\s*\(max-width:\s*900px\)\s*\{\s*\.vw-check-raster\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/,
    );
    expect(checkCss).toMatch(
      /\.hans-seite\s+\.vw-check-raster\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/,
    );
    expect(hansLeisteCss).toMatch(
      /\.hans-unten:not\(\.hans-seite\):has\(>\s*\.vw-check\)\s*>\s*\.hans-leiste\s*\{[^}]*border-top-left-radius:\s*0;[^}]*border-top-right-radius:\s*0;/,
    );
    expect(tutorSeiteCss).toMatch(
      /\.shell:not\(:has\(>\s*\.hans-unten\.hans-seite\)\):has\(\.tutor-whiteboard\)\s+\.vw-check\s*\{[^}]*width:\s*min\(74%,\s*900px\);/,
    );
  });
});
