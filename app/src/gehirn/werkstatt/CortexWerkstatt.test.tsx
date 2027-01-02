// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CortexWerkstatt } from "./CortexWerkstatt";
import { EINSTELLUNGEN_EN, setzeAppSprache } from "../../einstellungen/appSprache";
import { SEITEN } from "../../einstellungen/seiten";
import { NavigationKontext, type Navigation } from "../../layout/navigation";
import { EchteKachelVorschau } from "./EchteKachelVorschau";
import * as kalibrierungStore from "./kalibrierungStore";
import {
  assembleCortexBriefing,
  FAECHER_THEMEN,
  INITIAL_BAUSTEINE,
  routeTop3Vorlagen,
  VORLAGEN_KATALOG,
} from "./daten";
import { KachelSkizze } from "./KachelSkizze";
import { renderVorlagenKachelA } from "./kacheln/VorlagenKachelnA";
import { renderVorlagenKachelB } from "./kacheln/VorlagenKachelnB";
import { renderVorlagenKachelErweitert } from "./kacheln/VorlagenKachelnErweitert";
import { abschlussBus } from "../abschlussBus";
import { ansicht, FACH1, knoten, stand } from "../testdaten";
import type { TutorBrainUebersicht } from "../../api";
import { platziere3dOverlays, projiziere3dPunkt, type LabelKandidat3D, type Rechteck2D } from "./GehirnVisualTab";

import type { PruefstandBericht, PruefstandCheckErgebnis } from "./PruefstandTab";

const mockGehirn = vi.hoisted(() => ({
  ansicht: null as unknown,
  brain: null as TutorBrainUebersicht | null,
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockGehirn.invoke(...args),
}));

vi.mock("../../api", async (original) => ({
  ...(await original<typeof import("../../api")>()),
  gehirnAnsicht: vi.fn(async () => mockGehirn.ansicht),
  gehirnChronik: vi.fn(async () => []),
  tutorBrainUebersicht: vi.fn(async () => mockGehirn.brain),
  tutorBrainErfahrungZurueck: vi.fn(async () => ({
    id: "cw-exp-1",
    regel: "Erst Bild, dann Formel",
    grund: "Test",
    seit: "2026-12-19",
  })),
}));

function bauePruefstandBericht(
  checkId?: string,
  fehlCheckId?: string,
): PruefstandBericht {
  const alle: PruefstandCheckErgebnis[] = [
    {
      id: "lektion-gold-pruefstand",
      titel: "1. Lektion-Prüfstand (Gold-Szenarien & Matrix-Raster)",
      bereich: "Lektion-Prüfstand",
      kurzbeschreibung: "Gold-Lektionen & Matrix-Raster",
      bestanden: fehlCheckId !== "lektion-gold-pruefstand",
      laufzeit_ms: 8,
      zusammenfassung: "10 Gold-Szenarien geprüft (Erklär-Qualität 100 %, Frage-Qualität 100 %, 0 Befunde).",
      befunde:
        fehlCheckId === "lektion-gold-pruefstand"
          ? ["lekt_lichtbrechung: Raster-Befund erkannt"]
          : [],
      nachweis: { check: "lektion-gold-pruefstand", szenarien_anzahl: 10 },
    },
    {
      id: "harte-szenarien-did03",
      titel: "2. Vier harte Szenarien (Zwischenfrage, Rechenfehler, Blockade, No-Spoiler)",
      bereich: "DID-03",
      kurzbeschreibung: "4 harte Szenarien & Schrittprüfung",
      bestanden: fehlCheckId !== "harte-szenarien-did03",
      laufzeit_ms: 5,
      zusammenfassung: "Alle 4 harten Szenario-Familien und Schrittprüfung geprüft, 0 Befunde.",
      befunde:
        fehlCheckId === "harte-szenarien-did03"
          ? ["lekt_hard_no_spoiler: Gegenbeispiel nicht erkannt"]
          : [],
      nachweis: { check: "harte-szenarien-did03", schrittpruefung_fehler_index: 1 },
    },
    {
      id: "tutor-eval-golden-suite",
      titel: "3. Tutor-Eval Golden-Suite (Train & Holdout)",
      bereich: "Eval-Suite",
      kurzbeschreibung: "Golden-Suite Train/Holdout",
      bestanden: fehlCheckId !== "tutor-eval-golden-suite",
      laufzeit_ms: 3,
      zusammenfassung: "12 Golden-Fälle (9 Train, 3 Holdout) geprüft, 0 Abweichungen.",
      befunde: [],
      nachweis: { check: "tutor-eval-golden-suite", faelle: 12 },
    },
    {
      id: "didaktik-policy-guardrails",
      titel: "4. Didaktik-Policy & Guardrails (Formel-Gate, Spoiler, Blockade)",
      bereich: "Didaktik-Policy",
      kurzbeschreibung: "Policy & Guardrails",
      bestanden: fehlCheckId !== "didaktik-policy-guardrails",
      laufzeit_ms: 2,
      zusammenfassung: "Formel-Gate, No-Spoiler, Anti-Sykophantie und Blockade-Signal geprüft, 0 Befunde.",
      befunde: [],
      nachweis: { check: "didaktik-policy-guardrails", spoiler_erkannt: true },
    },
    {
      id: "assembler-token-g1-router",
      titel: "5. Assembler-Token-Budget, G1-Schutz & Code-Router",
      bereich: "Assembler & G1",
      kurzbeschreibung: "Assembler, G1-Schutz & Top-3-Router",
      bestanden: fehlCheckId !== "assembler-token-g1-router",
      laufzeit_ms: 4,
      zusammenfassung: "Prompt assembliert (4210 geschätzte Tokens, G1-Block aktiv), Router deterministisch.",
      befunde: [],
      nachweis: { check: "assembler-token-g1-router", g1_konflikt_geblockt: true },
    },
  ];
  const checks = checkId ? alle.filter((c) => c.id === checkId) : alle;
  const bestanden_anzahl = checks.filter((c) => c.bestanden).length;
  return {
    gesamt_bestanden: bestanden_anzahl === checks.length && checks.length > 0,
    bestanden_anzahl,
    gesamt_anzahl: checks.length,
    gesamt_laufzeit_ms: checks.reduce((s, c) => s + c.laufzeit_ms, 0),
    checks,
  };
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  abschlussBus.leere();
  mockGehirn.invoke.mockReset();
  mockGehirn.invoke.mockImplementation(async (cmd: string, args?: { checkId?: string }) => {
    if (cmd === "didaktik_pruefstand_laufen") {
      return bauePruefstandBericht(args?.checkId);
    }
    throw new Error(`Kein Tauri-Mock für ${cmd}`);
  });
  const heute = new Date().toISOString().slice(0, 10);
  mockGehirn.ansicht = {
    ...ansicht(
      [knoten("K-CW-1", { titel: "Bragg-Gesetz", fach: "F1", thema: "T11", stand: stand({ staerke: 0.85, koennen: "sitzt", belege: 3, zuletzt: heute }) })],
      [FACH1],
    ),
    themen: [
      {
        thema: "T11",
        staerke: 0.85,
        vertrauen: 0.8,
        knoten: 1,
        kaum: 0,
        wackelig: 0,
        sitzt: 1,
        schwaechste: ["K-CW-1"],
        anfang: { allein: 1, mit_hilfe: 0, gesamt: 1, staerke: 0.85, zuletzt: heute },
        durchgerechnet: { allein: 1, mit_hilfe: 0, gesamt: 1, staerke: 0.85, zuletzt: heute },
        wirkt: {
          arten: [
            { art: "skizze", titel: "Skizze", fragen_allein: 1, fragen_gesamt: 1, daumen_hoch: 1, daumen_runter: 0 },
          ],
          zeile: "Skizze",
        },
      },
    ],
  };
  mockGehirn.brain = {
    haupt_brain: {
      begleitung_version: 2,
      begleitung_ueberschrieben: false,
      didaktik_module: ["Hilfeleiter"],
      skills_version: 4,
      modus_prompts: ["lektion"],
    },
    nutzer_gedaechtnis: {
      profil_vorhanden: false,
      globale_erfahrungen: [{ id: "cw-exp-1", regel: "Erst Bild, dann Formel", grund: "Test", seit: heute }],
      cortex_erfahrungen: {},
      cortex_lernregeln: {},
      max_regeln_je_bereich: 15,
    },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  abschlussBus.leere();
});

const klickText = async (muster: RegExp) => {
  const knopf = Array.from(host.querySelectorAll("button")).find((b) => muster.test(b.textContent ?? ""));
  expect(knopf, `Knopf nicht gefunden: ${muster}`).toBeTruthy();
  await act(async () => {
    knopf!.click();
  });
};

describe("CortexWerkstatt — Gehirn (Alltag) & Tutor-Werkstatt (Einstellungen)", () => {
  it("zeigt im Gehirn die 4 Nutzer-Bereiche inkl. Live-Lern-Visualisierung, 1-Klick-Undo und verschiebbarem Flowchart", async () => {
    abschlussBus.melde({
      brettId: "B-CW-1",
      titel: "Bragg-Gesetz · Herleitung",
      cortex: "E4",
      art: "lektion",
      zusammenfassung: "Aus Test-Lektion",
    });
    await act(async () => {
      root.render(<CortexWerkstatt bereich="gehirn" />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(host.querySelector('[data-testid="cortex-werkstatt"]')).toBeTruthy();
    expect(host.textContent).toContain("Was hat mein Gehirn / Cortex gerade von mir gelernt?");
    expect(host.textContent).toContain("Bragg-Gesetz · Herleitung");
    await klickText(/^Abschließen$/);
    expect(host.textContent).toContain("Fertig ✓");

    // 6-Region Focus Bar (G1–G6), Neuron-Inspektor, echtes 1-Klick-Undo & Vollbild
    await klickText(/G2 Vorlagen/);
    expect(host.textContent).toContain("G2 · OKZIPITALLAPPEN");
    expect(host.textContent).toContain("Skizze");
    await klickText(/G3 Stil/);
    await klickText(/1-Klick-Undo/);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    await klickText(/^Vollbild$/);
    const fsSchliessen = Array.from(document.body.querySelectorAll("button")).find((b) =>
      /^Schließen$/.test(b.textContent ?? ""),
    );
    expect(fsSchliessen).toBeTruthy();
    await act(async () => {
      fsSchliessen!.click();
    });

    // Verständnis-Test wechseln
    await klickText(/Verständnis-Test öffnen/);
    expect(host.textContent).toContain("Variante A hat mir mehr geholfen");
    await klickText(/^Gehirn$/);

    await klickText(/^Flowchart$/);
    expect(host.textContent).toContain("▶ START HIER");
    expect(host.textContent).toContain("cortex_frage(vault, thema)");
    await klickText(/Manuell „Knapp & Genau Skriptum“/);
    expect(host.textContent).toContain("Override: Knapp + Genau Skriptum");
    await klickText(/Großansicht/);
    expect(host.textContent).toContain("Vollbild schließen");
  });

  it("rendert den 90°-Flowchart mit streng orthogonalen SVG-Kanten, anklickbaren G1–G6-Boxen, Zoom und Esc-Vollbild", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="gehirn" />);
    });
    await klickText(/^Flowchart$/);

    // Streng 90°-orthogonale SVG-Kanten (nur M/L, keine Kurven C/Q/A)
    const pfade = Array.from(host.querySelectorAll(".cw-hflow-svg > path")).map((p) => p.getAttribute("d") ?? "");
    expect(pfade.length).toBeGreaterThanOrEqual(10);
    for (const d of pfade) {
      expect(d).toMatch(/^M\s+\d+\s+\d+(?:\s+L\s+\d+\s+\d+)+$/);
    }

    // Klick auf einzelne G1–G6-Box öffnet deren Details im Inspector
    expect(host.textContent).toContain(`G2 Vorlagen (${VORLAGEN_KATALOG.length})`);
    expect(host.textContent).not.toContain("G2 Vorlagen (17)");
    await klickText(/G1 Gold-Kern/);
    expect(host.querySelector(".cw-hflow-inspector")?.textContent).toContain("lade_haupt_brain(modus)");
    await klickText(/G5 Stand \(Logs\)/);
    expect(host.querySelector(".cw-hflow-inspector")?.textContent).toContain("cortex_frage(vault, thema)");

    // Szenarien heben passende Pfade hervor
    await klickText(/Auto · Analysis III \(Hänger\)/);
    expect(host.textContent).toContain("Sweller: stark geführt");
    await klickText(/Nach Abschluss \(Reflector → Curator\)/);
    expect(host.textContent).toContain("Auto · G3–G5 (+ Undo)");

    // Zoom lässt sich sauber bis 45 % verkleinern und per Vollbild + Esc steuern
    const minus = host.querySelector<HTMLButtonElement>('button[aria-label="Verkleinern"]')!;
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        minus.click();
      });
    }
    expect(host.querySelector(".cw-hflow-zoom-wert")?.textContent).toBe("45 %");

    await klickText(/Alles sehen/);
    await klickText(/Vollbild/);
    expect(document.body.querySelector('[role="dialog"][aria-label="Cortex-Flowchart Vollbild"]')).toBeTruthy();
    // 1. Esc schließt zuerst nur die offene Kachel-Detailkarte — Vollbild bleibt offen!
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="Cortex-Flowchart Vollbild"]')).toBeTruthy();
    expect(document.body.querySelector(".cw-hflow-inspector")).toBeNull();
    // 2. Esc (ohne offene Kachel) schließt das Vollbild
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="Cortex-Flowchart Vollbild"]')).toBeNull();
  });

  it("zeigt im Gehirn nur Rückfragen + Protokoll und den Abschluss-Feedback-Simulator in Tutor-Werkstatt", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="gehirn" />);
    });
    await klickText(/Curator & Rückfragen/);
    expect(host.textContent).not.toContain("Abschluss-Feedback testen");
    expect(host.textContent).toContain("Optik: p- vs. s-Polarisation visuell kodieren");
    await klickText(/^In Cortex übernehmen$/);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Optik: p- vs. s-Polarisation");

    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    await klickText(/Curator-Test/);
    expect(host.textContent).toContain("Abschluss-Feedback testen");
    await klickText(/Reflector-Lauf auslösen/);
    expect(host.textContent).toContain("QM: Rückmeldung aus Übung umsetzen");
  });

  it("erzeugt im persönlichen Verständnistest (Gehirn) einen persönlichen Cortex-Baustein ohne Admin-Umschalter", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="gehirn" />);
    });
    await klickText(/^Verständnis-Test$/);
    expect(host.textContent).not.toContain("A · Allgemein (Admin / Standard");
    await klickText(/Variante A hat mir mehr geholfen/);
    await klickText(/In meinen Cortex speichern/);
    expect(host.textContent).toContain("Persönlicher Cortex-Baustein gespeichert");
  });

  it("zeigt in der Tutor-Werkstatt (Einstellungen) wieder die vollständige alte Cortex-Übersicht", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    expect(host.querySelector('[data-testid="tutor-werkstatt"]')).toBeTruthy();
    expect(host.textContent).toContain("Wie der Cortex als System arbeitet");
    expect(host.textContent).toContain("Wie der Cortex kategorisiert");
    expect(host.textContent).toContain("Die 6 Gedächtnisse im Detail (G1–G6)");
    expect(host.textContent).toContain("Wer darf was fragen & ändern?");
  });

  it("rendert echte interaktive Erklärkacheln inkl. GeometrieSchnittKachel im Vorlagen-Katalog", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    await klickText(/Vorlagen-Katalog/);
    expect(host.textContent).toContain("Vorhersage-Stopp testen");
    await klickText(/Vorhersage-Stopp testen/);
    await klickText(/T halbiert sich/);
    expect(host.textContent).toContain("Bestätigt!");

    await klickText(/Grenzfläche & Winkel-Skizze/);
    const svg = host.querySelector(".cw-vorlage-detail svg.cw-echte-svg")!;
    expect(svg).toBeTruthy();
    // GeometrieSchnittKachel nutzt <tspan>-Indizes & deutsche Kommas statt EchteKachelVorschau
    expect(svg.querySelectorAll("tspan").length).toBeGreaterThan(0);
    expect(svg.textContent).not.toContain("θ_t");
    expect(svg.textContent).not.toContain("R_p:");
    expect(svg.textContent).not.toContain("R_s:");
    const regler = host.querySelector<HTMLInputElement>('.cw-vorlage-detail .cw-echte-kachel input[type="range"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(regler, "55");
      regler.dispatchEvent(new Event("input", { bubbles: true }));
      regler.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.querySelector(".cw-vorlage-detail .cw-pille")?.textContent).not.toContain("≈ 90°");
    await act(async () => {
      setter.call(regler, "56");
      regler.dispatchEvent(new Event("input", { bubbles: true }));
      regler.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.querySelector(".cw-vorlage-detail .cw-pille")?.textContent).toContain("≈ 90°");
  });

  it("prüft Brewster-Toleranz (0,5°), Kommaformat & Indizes auch in EchteKachelVorschau", async () => {
    await act(async () => {
      root.render(<EchteKachelVorschau typ="brewster" />);
    });
    expect(host.textContent).not.toContain("`regler_aufgabe`");
    expect(host.textContent).toContain("Wert prüfen (Rust-Check)");
    const svg = host.querySelector("svg.cw-echte-svg")!;
    expect(svg.querySelectorAll("tspan").length).toBeGreaterThan(0);
    expect(svg.textContent).not.toContain("θ_t");

    const thetaRegler = host.querySelectorAll<HTMLInputElement>('input[type="range"]')[0];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(thetaRegler, "55");
      thetaRegler.dispatchEvent(new Event("input", { bubbles: true }));
      thetaRegler.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await klickText(/Wert prüfen \(Rust-Check\)/);
    expect(host.textContent).toContain("Zu klein");
    expect(svg.textContent).not.toContain("Brewster!");

    await act(async () => {
      setter.call(thetaRegler, "56");
      thetaRegler.dispatchEvent(new Event("input", { bubbles: true }));
      thetaRegler.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await klickText(/Wert prüfen \(Rust-Check\)/);
    expect(host.textContent).toContain("Getroffen");
    expect(svg.textContent).toContain("≈ 90° (Brewster!)");
  });

  it("startet im Admin-Verständnistest bei Confidence < 75 % den Verzweigungs-Verlauf ohne Individuell-Umschalter", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    await klickText(/Admin-Verständnistest/);
    expect(host.textContent).not.toContain("B · Individuell (Nutzer / Stil");
    const varianteB = host.querySelectorAll(".cw-ab-karte")[1]!;
    expect(varianteB.querySelector(".cw-pille")).toBeTruthy();
    expect(varianteB.querySelectorAll("svg.cw-echte-svg tspan").length).toBeGreaterThan(0);
    expect(varianteB.textContent).not.toContain("Reflexion R(θ₁)");
    await klickText(/Direktbeschriftung \+ 90°-Marker/);

    const slider = host.querySelector<HTMLInputElement>('input[aria-label="Confidence-Level"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(slider, "60");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await klickText(/Mit Feedback verbessern/);
    expect(host.textContent).toContain("Runde 2 / 3");
    expect(host.textContent).toContain("Verlauf dieser Kachel");
  });

  it("arbeitet im Admin-Verständnistest erst alle offenen Fälle durch und wiederholt erst nach bewusster neuer Runde", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    await klickText(/Admin-Verständnistest/);
    await klickText(/Wann \/ Wo \/ Wie/);

    // Fall 1 speichern → springt zu Fall 2
    await klickText(/Wählen: Lektion = Kern/);
    await klickText(/Standard aktualisieren & Weiter/);
    expect(host.textContent).toContain("Weiter zu „Wann stoppt der Tutor");
    expect(host.textContent).toContain("1 offen");

    // Fall 2 speichern → alle durch, kein stilles Zurückspringen auf Fall 1
    await klickText(/Wählen: Aktiv alle 2 Kacheln/);
    await klickText(/Standard aktualisieren & Weiter/);
    expect(host.textContent).toContain("Alle Fälle in diesem Bereich sind durch");
    expect(host.textContent).toContain("Neue Durchgangsrunde starten");
  });

  it("zeigt Live-Assembler mit 5-Fragen-Check, Playbook-Gold-Reset und System-Prüfstand", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    await klickText(/Live-Assembler/);
    expect(host.textContent).toContain("5-Fragen-Denkschleife des Tutors");
    expect(host.textContent).toContain("Auto aktiv (G5/G4 steuern)");

    await klickText(/Regeln & Playbook/);
    await klickText(/1-Klick-Reset auf Gold-Standard/);
    expect(host.textContent).toContain("Stand vor Reset wiederherstellen");
    await klickText(/Stand vor Reset wiederherstellen/);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("wiederhergestellt");

    await klickText(/System-Prüfstand/);
    await klickText(/Alle 5 Checks ausführen/);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockGehirn.invoke).toHaveBeenCalledWith("didaktik_pruefstand_laufen", {});
    expect(host.textContent).toContain("5 / 5 bestanden");
  });

  it("führt im System-Prüfstand echtes IPC-Invoking für Pass-, Fail- und Fehlerfälle aus (Karte 3356)", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    await klickText(/System-Prüfstand/);

    // 1. Pass-Fall: Einzel-Check via checkId + Gesamtlauf
    const karteDid03 = host.querySelector('[data-testid="pruefstand-check-harte-szenarien-did03"]')!;
    const einzelKnopf = karteDid03.querySelector("button")!;
    await act(async () => {
      einzelKnopf.click();
      await Promise.resolve();
    });
    expect(mockGehirn.invoke).toHaveBeenCalledWith("didaktik_pruefstand_laufen", {
      checkId: "harte-szenarien-did03",
    });
    expect(karteDid03.textContent).toContain("✓ Bestanden");
    expect(karteDid03.textContent).toContain("5 ms");
    expect(karteDid03.textContent).toContain("schrittpruefung_fehler_index");

    // 2. Fail-Fall: Ein Check liefert bestanden=false samt konkretem Befund
    mockGehirn.invoke.mockImplementationOnce(async () =>
      bauePruefstandBericht(undefined, "harte-szenarien-did03"),
    );
    await klickText(/Alle 5 Checks ausführen/);
    await act(async () => {
      await Promise.resolve();
    });
    expect(host.textContent).toContain("4 / 5 bestanden");
    expect(host.textContent).toContain("1 fehlgeschlagen");
    expect(karteDid03.textContent).toContain("✗ Fehlgeschlagen");
    expect(karteDid03.textContent).toContain("lekt_hard_no_spoiler: Gegenbeispiel nicht erkannt");

    // 3. Fehlerfall: IPC lehnt ab → ehrliche Fehlermeldung im UI, keine stillen Mocks
    await klickText(/Zurücksetzen/);
    mockGehirn.invoke.mockRejectedValueOnce(new Error("Rust-Prüfstand nicht erreichbar"));
    await klickText(/Alle 5 Checks ausführen/);
    await act(async () => {
      await Promise.resolve();
    });
    const fehlerBox = host.querySelector('[data-testid="pruefstand-fehler"]');
    expect(fehlerBox?.getAttribute("role")).toBe("alert");
    expect(fehlerBox?.textContent).toContain("Rust-Prüfstand nicht erreichbar");
    expect(host.textContent).toContain("0 / 5 bestanden");
  });

  it("routet deterministisch Top-3-Vorlagen und wendet Modell-ID + Sitzungs-Override im Assembler an", () => {
    const top = routeTop3Vorlagen("Konturintegral Polstelle komplexe Ebene Residuensatz", VORLAGEN_KATALOG);
    expect(top).toHaveLength(3);
    expect(top[0].vorlage.key).toBe("komplexe-ebene");

    const optik = assembleCortexBriefing(
      {
        themaId: "optik-brewster",
        modus: "lektion",
        modell: "gemini-flash",
        wunsch: "Brewster-Winkel",
        tiefe: "knapp",
        skriptum: "genau",
      },
      INITIAL_BAUSTEINE,
      VORLAGEN_KATALOG,
      FAECHER_THEMEN,
    );
    expect(optik.schichten.fach.every((b) => b.fach === "optik")).toBe(true);
    expect(optik.schichten.modell.some((b) => b.modell === "gemini")).toBe(true);
    expect(optik.istOverride).toBe(true);
    expect(optik.fuehrung.grad).toBe("kompakt");
    expect(optik.tokens.gesamt).toBeLessThan(3000);
  });

  it("liefert für alle 25 Vorlagen echte Kacheln ohne KachelSkizze-Fallback und mit sauberem KaTeX", async () => {
    expect(VORLAGEN_KATALOG).toHaveLength(25);
    for (const v of VORLAGEN_KATALOG) {
      for (const ab of ["A", "B"] as const) {
        const kachel =
          renderVorlagenKachelA(v.key, ab, 56, { varianteId: `${v.key}-r1-${ab.toLowerCase()}` }) ??
          renderVorlagenKachelB(v.key, ab, 56, {
            varianteId: `${v.key}-r1-${ab.toLowerCase()}`,
            thema: v.key === "herleitung-fluss" ? "residuum" : undefined,
          }) ??
          renderVorlagenKachelErweitert(v.key, ab, 56, { varianteId: `${v.key}-r1-${ab.toLowerCase()}` });
        expect(kachel, `Fehlende echte Kachel für ${v.key} (${ab})`).not.toBeNull();
        await act(async () => {
          root.render(<>{kachel}</>);
        });
        expect(host.querySelector(".cw-svg"), `Dummy KachelSkizze in ${v.key} (${ab})`).toBeNull();
        expect(host.querySelector(".brett-formel-kaputt"), `Kaputtes KaTeX in ${v.key} (${ab})`).toBeNull();
        expect(host.querySelector(".brett-rz-kaputt"), `Kaputte Rechenzeile in ${v.key} (${ab})`).toBeNull();
        expect(host.querySelector(".katex-error"), `KaTeX-Fehler in ${v.key} (${ab})`).toBeNull();
      }
      // Mini-Skizze im Vorlagen-Katalog / Live-Assembler darf nicht im Text-Fallback landen
      await act(async () => {
        root.render(<KachelSkizze art={v.skizze} />);
      });
      const svg = host.querySelector("svg.cw-svg");
      expect(svg, `Fehlende KachelSkizze für ${v.key} (${v.skizze})`).toBeTruthy();
      expect(svg!.children.length, `KachelSkizze fiel auf Fallback zurück für ${v.key} (${v.skizze})`).toBeGreaterThan(1);
    }

    // Carnot-Schleife bleibt auch am unteren Regler-Rand (350 K) überschneidungsfrei und ohne Text-Überlappung
    for (const param of [0, 100]) {
      await act(async () => {
        root.render(<>{renderVorlagenKachelErweitert("phasendiagramm-thermo", "B", param)}</>);
      });
      const texte = Array.from(host.querySelectorAll("svg.cw-echte-svg text"));
      const yOf = (substr: string) => Number(texte.find((el) => el.textContent?.includes(substr))?.getAttribute("y"));
      const yTh = yOf("Isotherm T_h");
      const yWork = yOf("W = ∮ p dV");
      const yTk = yOf("Isotherm T_k");
      expect(yTh).toBeLessThan(yWork - 14);
      expect(yWork).toBeLessThan(yTk - 14);
    }
  });

  it("repariert herleitung-fluss mit .brett-el.brett-rechnung als direktem Grid-Parent und echter A/B-Didaktik", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    await klickText(/Admin-Verständnistest/);

    const sel = host.querySelector<HTMLSelectElement>('select[aria-label="Vorlage wählen"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(sel, "herleitung-fluss");
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const karten = Array.from(host.querySelectorAll(".cw-ab-karte"));
    expect(karten).toHaveLength(2);

    // Beide Karten nutzen .brett-el.brett-rechnung als direkten Grid-Parent für .brett-rz (subgrid!)
    for (const karte of karten) {
      const rechnung = karte.querySelector(".brett-el.brett-rechnung.cw-rechnung-wrap")!;
      expect(rechnung).toBeTruthy();
      const zeilen = Array.from(rechnung.children).filter((c) => c.classList.contains("brett-rz"));
      expect(zeilen.length).toBeGreaterThanOrEqual(2);
      for (const z of zeilen) {
        expect([...z.children].map((c) => c.className)).toEqual([
          "brett-rz-l",
          "brett-rz-q",
          "brett-rz-r",
          "brett-rz-w",
        ]);
      }
    }

    // Variante A hat keinen Ziel-Anker & --rz-warum: 0px (ohne-warum), Variante B hat Ziel-Anker & Nächster Schritt
    expect(karten[0].querySelector(".cw-herl-ziel")).toBeNull();
    expect(karten[0].querySelector(".ohne-warum")).toBeTruthy();
    expect(karten[1].querySelector(".cw-herl-ziel")).toBeTruthy();
    const vorherB = karten[1].querySelectorAll(".brett-rz").length;
    expect(vorherB).toBe(3);

    await klickText(/Nächster Schritt/);
    expect(karten[1].querySelectorAll(".brett-rz").length).toBe(4);
  });

  it("zeigt bei Wann/Wo/Wie (G1), Minilektionen (G1+G2) und Persönlich interaktive Szenen + echte Kacheln", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    await klickText(/Admin-Verständnistest/);

    // 1. Wann / Wo / Wie (G1-Regie): Arbeitsflächen-Vorschau + KaTeX
    await klickText(/Wann \/ Wo \/ Wie/);
    expect(host.querySelector(".cw-regie-mini-layout")).toBeTruthy();
    expect(host.querySelectorAll(".cw-ab-buehne .katex").length).toBeGreaterThan(0);

    // 2. Minilektionen (G1+G2): echte Kacheln eingebettet & Schrittwechsel
    await klickText(/Minilektionen/);
    expect(host.textContent).toContain("Schritt 2 · Tafel rechts");
    expect(host.querySelector(".cw-ab-buehne .cw-echte-kachel")).toBeTruthy();
    await klickText(/Schritt 3 · Lektion links/);
    expect(host.querySelector(".cw-ab-buehne .brett-el.brett-rechnung")).toBeTruthy();

    // 3. Persönlicher Verständnistest im Gehirn: kein KachelSkizze-Dummy mehr
    await act(async () => {
      root.render(<CortexWerkstatt bereich="gehirn" />);
    });
    await klickText(/^Verständnis-Test$/);
    expect(host.querySelector(".cw-ab-buehne .cw-svg")).toBeNull();
    expect(host.querySelector(".cw-ab-buehne .brett-el.brett-rechnung")).toBeTruthy();
    expect(host.querySelectorAll(".cw-ab-buehne .katex").length).toBeGreaterThan(2);
  });

  it("behält neu angelegte Vorlagen über Tab-Wechsel & Reload und setzt beim Sprung ins Admin-Verständnistest auf Einzel-Kacheln zurück", async () => {
    localStorage.clear();
    try {
      await act(async () => {
        root.render(<CortexWerkstatt bereich="einstellungen" />);
      });
      expect(host.querySelector('[data-testid="cw-tab-vorlagen"] .cw-tab-badge')?.textContent).toBe("25");

      // Zuerst Admin-Verständnistest auf Regie (G1) stellen
      await klickText(/Admin-Verständnistest/);
      await klickText(/Wann \/ Wo \/ Wie/);
      expect(host.querySelector('.cw-ab-bereich-leiste [role="tab"][aria-selected="true"]')?.textContent).toContain(
        "Wann / Wo / Wie",
      );

      // Im Vorlagen-Katalog neue Vorlage anlegen
      await klickText(/Vorlagen-Katalog/);
      await klickText(/\+ Neue Vorlage \/ Untertyp/);
      const titelFeld = host.querySelector<HTMLInputElement>('input[placeholder*="3D-Molekül"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(titelFeld, "Feynman-Diagramm");
        titelFeld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await klickText(/In Repo-Katalog aufnehmen/);
      await act(async () => {
        await Promise.resolve();
      });

      const vorlagenTab = host.querySelector('button[role="tab"][aria-selected="true"]');
      expect(vorlagenTab?.textContent).toContain("Vorlagen-Katalog");
      expect(vorlagenTab?.querySelector(".cw-tab-badge")?.textContent).toBe("26");
      expect(host.textContent).toContain("26 Grundtypen");
      expect(host.querySelector(".cw-vorlage-detail code")?.textContent).toBe("feynman-diagramm");

      // Sprung ins Admin-Verständnistest muss trotz vorherigem Regie-Tab wieder auf Einzel-Kacheln (G2) landen
      await klickText(/Im Admin-Verständnistest prüfen/);
      expect(host.querySelector('.cw-ab-bereich-leiste [role="tab"][aria-selected="true"]')?.textContent).toContain(
        "Einzel-Kacheln (G2)",
      );
      expect(host.querySelector<HTMLSelectElement>('select[aria-label="Vorlage wählen"]')?.value).toBe(
        "feynman-diagramm",
      );

      // Nach komplettem Unmount + Remount bleibt die neue Vorlage aus localStorage/Vault erhalten
      await act(async () => {
        root.unmount();
      });
      root = createRoot(host);
      await act(async () => {
        root.render(<CortexWerkstatt bereich="einstellungen" />);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      await klickText(/Vorlagen-Katalog/);
      expect(host.textContent).toContain("26 Grundtypen");
      expect(host.textContent).toContain("Feynman-Diagramm");
    } finally {
      localStorage.clear();
    }
  });

  it("vergibt bei Kollision mit eingebautem Schlüssel (Geometrie Schnitt) einen freien Key und behält ihn nach Reload", async () => {
    localStorage.clear();
    try {
      await act(async () => {
        root.render(<CortexWerkstatt bereich="einstellungen" />);
      });
      await klickText(/Vorlagen-Katalog/);
      await klickText(/\+ Neue Vorlage \/ Untertyp/);

      const titelFeld = host.querySelector<HTMLInputElement>('input[placeholder*="3D-Molekül"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(titelFeld, "Geometrie Schnitt");
        titelFeld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await klickText(/In Repo-Katalog aufnehmen/);
      await act(async () => {
        await Promise.resolve();
      });

      expect(host.textContent).toContain("26 Grundtypen");
      expect(host.querySelector(".cw-vorlage-detail code")?.textContent).toBe("geometrie-schnitt-2");

      // Unmount + Remount (Reload): neuer Eintrag bleibt erhalten und wird nicht weggefiltert
      await act(async () => {
        root.unmount();
      });
      root = createRoot(host);
      await act(async () => {
        root.render(<CortexWerkstatt bereich="einstellungen" />);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      await klickText(/Vorlagen-Katalog/);
      expect(host.textContent).toContain("26 Grundtypen");
      await klickText(/Geometrie Schnitt/);
      expect(host.querySelector(".cw-vorlage-detail code")?.textContent).toBe("geometrie-schnitt-2");
    } finally {
      localStorage.clear();
    }
  });

  it("behält während verspäteter IPC-Ladeantwort lokal angelegte Vorlagen per Merge nach Key", async () => {
    localStorage.clear();
    let resolveLaden!: (daten: kalibrierungStore.G2KalibrierDatei) => void;
    const ladeSpy = vi.spyOn(kalibrierungStore, "ladeG2Kalibrierung").mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveLaden = res;
        }),
    );
    try {
      await act(async () => {
        root.render(<CortexWerkstatt bereich="einstellungen" />);
      });
      await klickText(/Vorlagen-Katalog/);
      await klickText(/\+ Neue Vorlage \/ Untertyp/);

      const titelFeld = host.querySelector<HTMLInputElement>('input[placeholder*="3D-Molekül"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(titelFeld, "Lokal Schnell");
        titelFeld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await klickText(/In Repo-Katalog aufnehmen/);
      await act(async () => {
        await Promise.resolve();
      });
      expect(host.textContent).toContain("26 Grundtypen");
      expect(host.querySelector(".cw-vorlage-detail code")?.textContent).toBe("lokal-schnell");

      // Jetzt trifft die verspätete IPC-Antwort mit einem älteren Eintrag aus dem Vault ein
      await act(async () => {
        resolveLaden({
          version: 1,
          eintraege: {},
          neueVorlagen: [
            {
              key: "vault-vorlage",
              titel: "Vault Vorlage",
              gruppe: "3D & Simulation",
              untertypen: [],
              beschreibung: "Verspätet geladen",
              erstelltAm: "2026-12-10T10:00:00.000Z",
            },
          ],
        });
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(host.textContent).toContain("27 Grundtypen");
      expect(host.textContent).toContain("Lokal Schnell");
      expect(host.textContent).toContain("Vault Vorlage");
    } finally {
      ladeSpy.mockRestore();
      localStorage.clear();
    }
  });

  it("verhindert abgeschnittene Texte & Überläufe in Vorlagen-Katalog, A/B-Rechnung und Tutor-Werkstatt (<= 1100 px)", () => {
    const css = readFileSync(resolve(__dirname, "cortex-werkstatt.css"), "utf8");

    // 1. Vorlagen-Katalog & eingebettete Karten-Buttons überschreiben einstellungen.css (`white-space: nowrap`)
    expect(css).toMatch(/\.cw-seite\.cw-seite-eingebettet\s+button:is\([^)]*\.cw-vorlage-karte[^)]*\)\s*\{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;/s);
    expect(css).toMatch(/\.cw-vorlage-karte\s*\{[^}]*min-width:\s*0;[^}]*overflow-wrap:\s*anywhere;/s);

    // 2. A/B-Rechenzeilen nutzen kein `min-width: max-content` oder `white-space: nowrap`, sondern sauberen Umbruch
    const rechnungBlock = css.match(/\.brett-el\.brett-rechnung\.cw-rechnung-wrap\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rechnungBlock).not.toContain("min-width: max-content");
    expect(rechnungBlock).not.toContain("white-space: nowrap");
    expect(rechnungBlock).toMatch(/min-width:\s*0;/);
    expect(css).toMatch(/\.cw-rechnung-scroll\s*\{[^}]*container-type:\s*inline-size;/s);
    expect(css).toMatch(/@container\s*\(max-width:\s*520px\)\s*\{[\s\S]*?\.brett-rz-w\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;/);

    // 3. Tutor-Werkstatt bricht Banner & Steuerleiste bei <= 1100 px ohne Überlauf um
    expect(css).toMatch(/\.cw-banner\s*\{[^}]*flex-wrap:\s*wrap;[^}]*min-width:\s*0;/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*1100px\)\s*\{[\s\S]*?\.cw-banner-zeile\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*1100px\)\s*\{[\s\S]*?\.cw-banner\s*\{[^}]*flex-direction:\s*column;/s);

    // 4. G1-G6-Karten brechen lange cxBezug-Pillen sauber um (#1764)
    expect(css).toMatch(/\.cw-g-oben\s*\{[^}]*flex-wrap:\s*wrap;[^}]*min-width:\s*0;/s);
    expect(css).toMatch(/\.cw-g-oben\s*>\s*\.cw-pille[^{]*\{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;[^}]*flex-shrink:\s*1;/s);
  });

  it("beschreibt die tatsächlichen Tutor-Werkstatt-Reiter inkl. Flowchart & Persönlichem Verständnistest und formatiert Curator-Status deutsch (#1764, #2201)", async () => {
    const werkstattSeite = SEITEN.find((s) => s.id === "werkstatt")!;
    expect(werkstattSeite.kurz).toContain("Flowchart");
    expect(werkstattSeite.kurz).toContain("Persönlicher Verständnistest");
    expect(EINSTELLUNGEN_EN.werkstatt.kurz).toContain("flowchart");
    expect(EINSTELLUNGEN_EN.werkstatt.kurz).toContain("personal comprehension test");

    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    // Karte 3209: Einstellungen.tsx renders the page title & subtitle; embedded Tutor-Werkstatt omits duplicate h1/subtitle and dev tags
    expect(host.querySelector("h1")).toBeNull();
    expect(host.textContent).not.toContain("Basis: CX1–CX3");
    expect(host.textContent).not.toContain("Tiefe & Admin");

    await klickText(/Curator-Test/);
    await klickText(/^In Cortex übernehmen$/);
    expect(host.querySelector(".cw-erledigt-zeile")?.textContent).toContain("(übernommen)");
    expect(host.querySelector(".cw-erledigt-zeile")?.textContent).not.toContain("(uebernommen)");

    try {
      await act(async () => {
        setzeAppSprache("en");
      });
      await act(async () => {
        root.render(<CortexWerkstatt bereich="einstellungen" />);
      });
      await klickText(/^Reset sample data$/);
      expect(host.querySelector('[role="status"]')?.textContent).toContain("Reset sample data to initial state.");
    } finally {
      await act(async () => {
        setzeAppSprache("de");
      });
      localStorage.clear();
    }
  });

  it("stapelt 3D-Gehirn-Grids bei <= 960 px sauber einspaltig ohne waagrechten Überlauf (800 px Split-Screen, AT1668)", () => {
    const css = readFileSync(resolve(__dirname, "cortex-werkstatt.css"), "utf8");

    expect(css).toMatch(/\.cw-c3d-hero\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
    expect(css).toMatch(/\.cw-c3d-bottom-grid\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*960px\)\s*\{[\s\S]*?\.cw-c3d-hero\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*960px\)\s*\{[\s\S]*?\.cw-c3d-bottom-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s);
    expect(css).toMatch(/\.cw-c3d-stage\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
    expect(css).toMatch(/\.cw-c3d-canvas\s*\{[^}]*max-width:\s*100%;/s);
  });

  it("hält im 3D-Gehirn Vollbild-Kontrast im Hellmodus und verhindert überlappende 3D-Labels (#1706)", async () => {
    const tokens = readFileSync(resolve(__dirname, "../../design/tokens.css"), "utf8");
    const werkstatt = readFileSync(resolve(__dirname, "cortex-werkstatt.css"), "utf8");
    const stil = document.createElement("style");
    stil.textContent = tokens + "\n" + werkstatt;
    document.head.appendChild(stil);
    document.documentElement.setAttribute("data-theme", "hell");

    try {
      await act(async () => {
        root.render(<CortexWerkstatt bereich="gehirn" />);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
      await klickText(/G4 Fächer/);
      await klickText(/^Vollbild$/);
      const portal = document.body.querySelector<HTMLElement>(".cw-c3d-fs-portal")!;
      expect(portal).toBeTruthy();
      expect(portal.getAttribute("data-theme")).toBe("dunkel");
      const badge = portal.querySelector<HTMLElement>(".cw-c3d-badge-g4")!;
      const okWert = portal.querySelector<HTMLElement>(".cw-text-ok")!;
      expect(getComputedStyle(badge).color).toBe("#9db7d8");
      expect(getComputedStyle(okWert).color).toBe("#9cc7a3");
      const schliessen = Array.from(portal.querySelectorAll("button")).find((b) => /^Schließen$/.test(b.textContent ?? ""))!;
      await act(async () => schliessen.click());
    } finally {
      stil.remove();
      document.documentElement.removeAttribute("data-theme");
    }

    // Kollisionsfreie Platzierung für Region-Pills + Neuron-Labels in Überblick/Themen/Detail/Vollbild
    const regionen: ReadonlyArray<{ id: "G1" | "G2" | "G3" | "G4" | "G5" | "G6"; name: string; pos: [number, number, number] }> = [
      { id: "G1", name: "G1 Gold-Kern", pos: [0, 38, 8] },
      { id: "G2", name: "G2 Vorlagen", pos: [148, -14, -14] },
      { id: "G3", name: "G3 Stil", pos: [-144, -26, 8] },
      { id: "G4", name: "G4 Fächer", pos: [6, -104, -6] },
      { id: "G5", name: "G5 Stand", pos: [-70, 88, -42] },
      { id: "G6", name: "G6 Pflege", pos: [132, 102, 6] },
    ];
    const knoten: ReadonlyArray<{ id: string; label: string; sub: string | null; main: boolean; pos: [number, number, number] }> = [
      { id: "g1_loop", label: "5-Fragen-Schleife", sub: null, main: true, pos: [0, 8, 0] },
      { id: "g3_bild", label: "Erst Bild → Formel", sub: "11× hilfreich", main: true, pos: [-112, -18, -38] },
      { id: "g4_optik", label: "Optik (+1 Regel)", sub: "p-/s-Polarisation", main: true, pos: [-15, -74, -48] },
      { id: "g4_ana", label: "Analysis III", sub: "Polstellen ×", main: true, pos: [38, -72, 46] },
      { id: "g2_strahl", label: "Top-3 Vorlagen", sub: "aus 21 aktiv", main: true, pos: [118, -22, -36] },
      { id: "g5_brew", label: "Brewster-Winkel", sub: "94 % sitzt", main: true, pos: [-64, 58, -64] },
      { id: "g5_res", label: "Residuensatz", sub: "3× Hänger", main: true, pos: [26, 54, -58] },
      { id: "g6_cur", label: "Reflector & Undo", sub: "vor 4 Min.", main: true, pos: [96, 88, -28] },
    ];

    for (const [viewW, viewH, fs, zoom] of [
      [760, 400, false, 1.04],
      [1280, 800, true, 1.04],
      [760, 400, false, 1.6],
    ] as const) {
      const cam = { yaw: 0.26, pitch: 0.14, zoom, panX: 0, panY: -4 };
      const pills = regionen.map((r) => {
        const p = projiziere3dPunkt(r.pos[0], r.pos[1], r.pos[2], cam, viewW, viewH, fs, 1);
        return { region: { id: r.id }, sx: p.sx, sy: p.sy, pz: p.pz, w: r.name.length * 6 + 20, h: 20 };
      });
      const dots = knoten.map((n) => {
        const p = projiziere3dPunkt(n.pos[0], n.pos[1], n.pos[2], cam, viewW, viewH, fs);
        return { x: p.sx, y: p.sy, pz: p.pz, dotR: 3.2 * Math.min(1.25, p.scale), n };
      });
      const labels: LabelKandidat3D[] = dots.map((d) => ({
        id: d.n.id,
        x: d.x,
        y: d.y,
        pz: d.pz,
        dotR: d.dotR,
        depthAlpha: 1,
        label: d.n.label,
        subText: zoom >= 1.35 || d.n.id === "g4_optik" ? d.n.sub : null,
        subColor: "#d9b266",
        mustShow: d.n.id === "g4_optik",
        main: d.n.main,
      }));
      const res = platziere3dOverlays(
        pills,
        labels,
        dots,
        { x0: 8, y0: 8, x1: fs ? viewW - 288 : viewW - 8, y1: viewH - 8 },
        "all",
        (t) => t.length * 5.8,
      );
      expect(res.labels.length).toBeGreaterThanOrEqual(7);
      const boxes: Rechteck2D[] = [
        ...res.pills.map((p) => ({ x0: p.sx - p.w / 2, y0: p.sy - p.h / 2, x1: p.sx + p.w / 2, y1: p.sy + p.h / 2 })),
        ...res.labels.map((l) => l.box),
      ];
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const overlap =
            Math.min(boxes[i].x1, boxes[j].x1) > Math.max(boxes[i].x0, boxes[j].x0) &&
            Math.min(boxes[i].y1, boxes[j].y1) > Math.max(boxes[i].y0, boxes[j].y0);
          expect(overlap, `Überlappung bei ${viewW}x${viewH} zoom=${zoom} zwischen #${i} und #${j}`).toBe(false);
        }
      }
    }
  });

  it("zeigt echte abgeschlossene Lektionen aus abschlussBus im Gehirn statt nur Hardcoded-Demos (#1896)", async () => {
    abschlussBus.melde({
      brettId: "B-QM-99",
      titel: "Quantenmechanik · Potentialtopf",
      cortex: "Quantenmechanik",
      art: "lektion",
      zusammenfassung: "3 Kapitel · im Gehirn übernehmen",
    });

    await act(async () => {
      root.render(<CortexWerkstatt bereich="gehirn" />);
    });

    const abschlussKarte = host.querySelector('[aria-label="Offene Lektions-Abschlüsse"]')!;
    expect(abschlussKarte).toBeTruthy();
    expect(abschlussKarte.textContent).toContain("Quantenmechanik · Potentialtopf");
    expect(abschlussKarte.textContent).not.toContain("Analysis III · Residuensatz");

    await klickText(/^Abschließen$/);
    expect(abschlussKarte.textContent).toContain("Fertig ✓");
    expect(abschlussBus.liste()[0].status).toBe("bestaetigt");
    expect(host.textContent).toContain("Quantenmechanik · Potentialtopf");
  });

  it("öffnet Persönlichen Verständnistest und Flowchart direkt als Reiter der Tutor-Werkstatt statt ins leere Gehirn (#2201)", async () => {
    const geheZu = vi.fn();
    const nav = { geheZu } as unknown as Navigation;
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <CortexWerkstatt bereich="einstellungen" />
        </NavigationKontext.Provider>,
      );
    });
    const reiter = (name: string) =>
      Array.from(host.querySelectorAll(".cw-tabs button")).find((b) => b.textContent === name);

    // Übersicht-Knopf führt in den Reiter, nicht mehr per geheZu ins Gehirn
    await klickText(/^Persönlichen Verständnistest öffnen →$/);
    expect(geheZu).not.toHaveBeenCalled();
    expect(reiter("Persönlicher Verständnistest")?.getAttribute("aria-selected")).toBe("true");
    expect(host.textContent).not.toContain("A · Allgemein (Admin / Standard");
    await klickText(/Variante A hat mir mehr geholfen/);
    await klickText(/In meinen Cortex speichern/);
    expect(host.textContent).toContain("Persönlicher Cortex-Baustein gespeichert");

    // Admin-Verständnistest bleibt Admin
    await klickText(/^Admin-Verständnistest$/);
    expect(host.querySelector('[aria-label="Was im Admin-Verständnistest geprüft wird"]')).toBeTruthy();

    // 90°-Flowchart als eigener Reiter
    await klickText(/^Flowchart$/);
    expect(reiter("Flowchart")?.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector('[aria-label="Interaktiver 90°-Flowchart-Canvas"]')).toBeTruthy();

    // Flowchart → G3 → „Verständnis-Test öffnen" führt ins Persönliche, nicht ins Admin
    await klickText(/G3 Stil & Modell/);
    await klickText(/^Verständnis-Test öffnen →$/);
    expect(reiter("Persönlicher Verständnistest")?.getAttribute("aria-selected")).toBe("true");
    expect(reiter("Admin-Verständnistest")?.getAttribute("aria-selected")).toBe("false");
    expect(host.querySelector('[aria-label="Was im Admin-Verständnistest geprüft wird"]')).toBeNull();
  });

  it("setzt sprachunabhängige data-tab- und data-testid-Selektoren auf allen Reitern in DE und EN (Karte 3241)", async () => {
    const werkstattTabs = [
      "uebersicht",
      "whiteboard",
      "assembler",
      "playbook",
      "vorlagen",
      "ab",
      "abIndividuell",
      "reflector",
      "pruefstand",
    ];
    const gehirnTabs = ["gehirn", "whiteboard", "reflector", "ab"];

    try {
      for (const sprache of ["de", "en"] as const) {
        await act(async () => {
          setzeAppSprache(sprache);
        });

        await act(async () => {
          root.render(<CortexWerkstatt bereich="einstellungen" />);
        });
        const wButtons = Array.from(host.querySelectorAll<HTMLButtonElement>('.cw-tabs button[role="tab"]'));
        expect(wButtons.map((b) => b.getAttribute("data-tab"))).toEqual(werkstattTabs);
        expect(wButtons.map((b) => b.getAttribute("data-testid"))).toEqual(werkstattTabs.map((id) => `cw-tab-${id}`));
        expect(host.querySelector('[data-testid="cw-tab-uebersicht"]')?.textContent).toBe(
          sprache === "en" ? "Overview" : "Übersicht",
        );
        expect(host.querySelector('[data-testid="cw-tab-ab"]')?.textContent).toBe(
          sprache === "en" ? "Admin comprehension test" : "Admin-Verständnistest",
        );
        expect(host.querySelector('[data-testid="cw-tab-abIndividuell"]')?.textContent).toBe(
          sprache === "en" ? "Personal comprehension test" : "Persönlicher Verständnistest",
        );

        const assemblerTab = host.querySelector<HTMLButtonElement>('[data-testid="cw-tab-assembler"]')!;
        await act(async () => {
          assemblerTab.click();
        });
        expect(assemblerTab.getAttribute("aria-selected")).toBe("true");

        await act(async () => {
          root.render(<CortexWerkstatt bereich="gehirn" />);
        });
        const gButtons = Array.from(host.querySelectorAll<HTMLButtonElement>('.cw-tabs button[role="tab"]'));
        expect(gButtons.map((b) => b.getAttribute("data-tab"))).toEqual(gehirnTabs);
        expect(gButtons.map((b) => b.getAttribute("data-testid"))).toEqual(gehirnTabs.map((id) => `cw-tab-${id}`));
        expect(host.querySelector('[data-testid="cw-tab-gehirn"]')?.textContent).toBe(sprache === "en" ? "Brain" : "Gehirn");
        expect(host.querySelector('[data-testid="cw-tab-ab"]')?.textContent).toBe(
          sprache === "en" ? "Comprehension test" : "Verständnis-Test",
        );
      }
    } finally {
      await act(async () => {
        setzeAppSprache("de");
      });
      localStorage.clear();
    }
  });

  it("zeigt im Verständnis-Test konkrete Prüffrage, Lösungs-Check, Vorwissen-Häkchen und 1-Klick-Lücken-Tags (Karte 3530)", async () => {
    localStorage.clear();
    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    await klickText(/Admin-Verständnistest/);

    const sel = host.querySelector<HTMLSelectElement>('select[aria-label="Vorlage wählen"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(sel, "geometrie-schnitt");
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const checkBox = host.querySelector('[data-testid="ab-verstaendnis-check"]')!;
    expect(checkBox).toBeTruthy();
    expect(checkBox.textContent).toContain("Prüffrage (mit dieser Kachel lösbar?):");
    expect(checkBox.textContent).toContain("Konnte ich damit lösen");
    expect(checkBox.textContent).toContain("Wusste ich schon vorher");

    // Lücken-Tags erscheinen bei "Teilweise — Schritt fehlt"
    expect(checkBox.textContent).not.toContain("Rechenbrücke fehlt");
    await klickText(/Teilweise — Schritt fehlt/);
    expect(checkBox.textContent).toContain("Rechenbrücke fehlt");
    await klickText(/Rechenbrücke fehlt/);

    const vorwissen = checkBox.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => {
      vorwissen.click();
    });
    expect(vorwissen.checked).toBe(true);

    await klickText(/Direktbeschriftung \+ 90°-Marker/);
    await klickText(/Standard aktualisieren & Weiter/);

    await vi.waitFor(() => {
      const gespeichert = JSON.parse(localStorage.getItem("brainfog.g2.kalibrierung.v1") || "{}");
      const eintrag = gespeichert.eintraege?.["geometrie-schnitt"];
      expect(eintrag?.verstaendnis).toBe("teilweise");
      expect(eintrag?.wussteSchon).toBe(true);
      expect(eintrag?.luecken).toEqual(["rechenbruecke_fehlt"]);
      expect(eintrag?.prueffrage).toContain("Brewster-Winkel");
    });
  });

  it("bietet die 15s-Mini-Tests Hinweise (Anti-Spoiler) und Erklärungs-Tempo mit 1-Klick-Speicherung (Karte 3591)", async () => {
    localStorage.clear();
    await act(async () => {
      root.render(<CortexWerkstatt bereich="einstellungen" />);
    });
    await klickText(/Admin-Verständnistest/);

    await klickText(/Hinweise \(Anti-Spoiler\)/);
    const miniBox = host.querySelector('[data-testid="ab-mini-test"]')!;
    expect(miniBox).toBeTruthy();
    expect(miniBox.textContent).toContain("Hilft selbst zu rechnen");
    expect(miniBox.textContent).toContain("Zu vage");
    expect(miniBox.textContent).toContain("Spoiler! (verrät Lösung)");

    await klickText(/Spoiler! \(verrät Lösung\)/);
    await vi.waitFor(() => {
      const gespeichert = JSON.parse(localStorage.getItem("brainfog.g3.ab.persoenlich.v1") || "{}");
      const erster = gespeichert.eintraege?.[0];
      expect(erster?.test_art).toBe("hinweis");
      expect(erster?.urteil).toBe("spoiler");
      expect(erster?.modell).toBeTruthy();
    });

    await klickText(/Erklärungs-Tempo/);
    expect(host.querySelector('[data-testid="ab-mini-test"]')?.textContent).toContain("Rechenbrücke fehlt");
    await klickText(/Rechenbrücke fehlt/);
    await vi.waitFor(() => {
      const gespeichert = JSON.parse(localStorage.getItem("brainfog.g3.ab.persoenlich.v1") || "{}");
      const erster = gespeichert.eintraege?.[0];
      expect(erster?.test_art).toBe("tempo");
      expect(erster?.urteil).toBe("rechenbruecke_fehlt");
      expect(erster?.luecken).toEqual(["rechenbruecke_fehlt"]);
      expect(erster?.modell).toBeTruthy();
    });
  });
});

