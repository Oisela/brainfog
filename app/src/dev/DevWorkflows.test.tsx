// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DevSeiten, devSeite } from "./spiel/DevSeiten";
import { STANDARD_PFADE } from "./DevPfade";
import { TutorDenkBalken } from "./TutorDenkBalken";
import { WorkflowBuehne, workflowBuehne } from "./WorkflowBuehne";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("6 A→B Workflows, TutorDenkBalken & Cortex-Onboarding (16. 12.)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    host.className = "hauptbereich";
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      devSeite.zeige(null);
      workflowBuehne.setze(null);
      root.unmount();
    });
    host.remove();
  });

  it("exposes all 6 A→B workflows with realistic starts and multi-column raster steps", () => {
    expect(STANDARD_PFADE.map((p) => p.id)).toEqual([
      "wf-1-lektion",
      "wf-2-uebung",
      "wf-3-probepruefung",
      "wf-4-pdf-lernen",
      "wf-5-latex",
      "wf-6-cortex",
    ]);
    const wf1 = STANDARD_PFADE[0];
    expect(wf1.stufen.length).toBe(11);
    expect(STANDARD_PFADE[1].stufen.length).toBe(7);
    expect(STANDARD_PFADE[2].stufen.length).toBe(6);
    for (const p of STANDARD_PFADE) {
      expect(p.stufen.every((s) => Boolean(s.denken?.phase && s.denken?.kurz))).toBe(true);
    }
    // Workflow 1 includes 3 start variants and jumping between all 4 endings.
    const anfangStufe = wf1.stufen.find((s) => s.id === "wf1-3-1-anfang");
    const endeStufe = wf1.stufen.find((s) => s.id === "wf1-5-1-ende-varianten");
    expect(anfangStufe?.denken?.aktionen?.length).toBe(3);
    expect(endeStufe?.denken?.aktionen?.length).toBe(4);
  });

  it("renders interactive WorkflowBuehne for tutor question choice, animated tutor thinking, and oral exam protocol", async () => {
    let kurz = false;
    await act(async () => {
      root.render(<WorkflowBuehne onWeiter={() => {}} />);
      workflowBuehne.setze({
        art: "tutor-frage-antwort",
        frage: "Warum wächst E innen linear?",
        antwort: "Größeres Thema.",
        onKurzErklaeren: () => (kurz = true),
        onLektionErstellen: () => {},
      });
    });
    expect(host.textContent).toContain("Kurz hier erklären");
    expect(host.textContent).toContain("Richtige Lektion erstellen");
    const btn = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Kurz hier erklären"))!;
    await act(async () => btn.click());
    expect(kurz).toBe(true);

    await act(async () => {
      workflowBuehne.setze({
        art: "tutor-denkt",
        titel: "Tutor bereitet vor …",
        untertitel: "Live",
        bis: 2,
        schritte: [
          { id: "1", titel: "1. Einordnen", text: "Elektrostatik" },
          { id: "2", titel: "2. Vorwissen", text: "Gauß sitzt" },
          { id: "3", titel: "3. Notation", text: "E, Q_ein" },
        ],
      });
    });
    expect(host.textContent).toContain("Elektrostatik");
    expect(host.textContent).toContain("Gauß sitzt");
    expect(host.textContent).not.toContain("E, Q_ein");

    await act(async () => {
      workflowBuehne.setze({ art: "muendlich-protokoll" });
    });
    expect(host.textContent).toContain("Abschluss-Protokoll");
    expect(host.textContent).toContain("Wacklig");
  });

  it("renders TutorDenkBalken inside .hauptbereich with collapsible details and quick-switch actions", async () => {
    let geklickt = "";
    await act(async () => {
      root.render(
        <TutorDenkBalken
          workflowTitel="1 · Lektion & Frage"
          schrittId="s1"
          schrittNr={2}
          schrittGesamt={6}
          schrittTitel="Assembler"
          denken={{
            phase: "Phase A · Tutor denkt",
            kurz: "Cortex geprüft.",
            defaultOffen: true,
            vorwissen: "Gauß sitzt",
            wiederholen: "2 Karten fällig",
            notation: "E(r), Q_ein",
            quellen: "Hauptskript S. 42",
            aktionen: [
              { label: "Variante A", aktiv: true, onClick: () => (geklickt = "A") },
              { label: "Variante B", onClick: () => (geklickt = "B") },
            ],
          }}
          kannZurueck
          onZurueck={() => {}}
          onWeiter={() => {}}
          onSchliessen={() => {}}
        />,
      );
    });
    const balken = host.querySelector(".dev-denk-balken")!;
    expect(balken).not.toBeNull();
    expect(balken.textContent).toContain("Gauß sitzt");
    expect(balken.textContent).toContain("2 Karten fällig");
    expect(balken.textContent).toContain("E(r), Q_ein");
    const btnB = [...balken.querySelectorAll("button")].find((b) => b.textContent === "Variante B")!;
    await act(async () => btnB.click());
    expect(geklickt).toBe("B");
  });

  it("lets Cortex onboarding classify Hauptskript, Zweitskript, Prof/Fremd old exams + Aufgespart + exam aids", async () => {
    await act(async () => {
      root.render(<DevSeiten />);
      devSeite.zeige("cortex", "qo", 0);
    });
    const dialog = document.querySelector(".ds-onboarding")!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Hauptskriptum");
    expect(dialog.textContent).toContain("Zweitskript");
    expect(dialog.textContent).toContain("eigener Prof");
    expect(dialog.textContent).toContain("fremd");
    expect(dialog.textContent).toContain("aufgespart");

    // Step through to Prüfung & Hilfsmittel (step 3) and Fertig & übernehmen (step 5).
    const weiter = () =>
      [...document.querySelectorAll<HTMLButtonElement>(".ds-onboarding footer button")].find((b) =>
        b.textContent?.includes("Weiter") || b.textContent?.includes("Fertig"),
      )!;
    await act(async () => weiter().click()); // step 2: Notation
    await act(async () => weiter().click()); // step 3: Prüfung & Hilfsmittel
    expect(document.querySelector(".ds-onboarding")?.textContent).toContain("Taschenrechner erlaubt");
    expect(document.querySelector(".ds-onboarding")?.textContent).toContain("Skript / Open-Book erlaubt");
    await act(async () => weiter().click()); // step 4: Termine
    await act(async () => weiter().click()); // step 5: Fertig
    await act(async () => weiter().click()); // Fertig & übernehmen

    // Profile updated live with classified sources and old-exam breakdown.
    expect(document.querySelector(".ds-onboarding")).toBeNull();
    expect(host.textContent).toContain("skript-ws26.pdf");
    expect(host.textContent).toContain("jackson-kap1-4.pdf");
    expect(host.textContent).toContain("2 vom Prof · 1 fremd · 2 aufgespart");
  });

  it("prevents known overlaps in CSS (PruefKopf below wb-kopf, LaTeX button above PDF tile, DenkBalken top-right away from tutor)", () => {
    const spielCss = readFileSync("src/dev/spiel/spiel.css", "utf8");
    const latexCss = readFileSync("src/schreiben/latex/latex.css", "utf8");
    const pfadeCss = readFileSync("src/dev/dev-pfade.css", "utf8");

    expect(spielCss).toMatch(/\.spiel-pruefkopf\s*\{[^}]*top:\s*calc\(var\(--s3\)\s*\+\s*var\(--wb-kopf-h/s);
    expect(latexCss).toMatch(/\.latex-oeffnen\s*\{[^}]*z-index:\s*var\(--z-schwebend\)/s);
    expect(pfadeCss).toMatch(/\.dev-denk-huelle\s*\{[^}]*right:\s*var\(--s4\)/s);
  });
});
