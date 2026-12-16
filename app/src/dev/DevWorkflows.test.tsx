// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TutorFundStreifen } from "../tutor/frei/tutorFund.platz";
import { tutorFund } from "../tutor/frei/tutorFund";
import { DevSeiten, devSeite } from "./spiel/DevSeiten";
import { STANDARD_PFADE } from "./DevPfade";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("6 A→B Workflows, in-app TutorFund check-off & Cortex/Prüfung entry paths (16. 12.)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    host.className = "hauptbereich";
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => {
      devSeite.zeige(null);
      tutorFund.leere();
      root.unmount();
    });
    host.remove();
  });

  it("exposes all 6 A→B workflows with complete entry paths and dashboard-only variant switches", () => {
    expect(STANDARD_PFADE.map((p) => p.id)).toEqual([
      "wf-1-lektion",
      "wf-2-uebung",
      "wf-3-probepruefung",
      "wf-4-pdf-lernen",
      "wf-5-latex",
      "wf-6-cortex",
    ]);
    const wf1 = STANDARD_PFADE[0];
    const wf3 = STANDARD_PFADE[2];
    expect(wf1.stufen.length).toBe(12);
    expect(STANDARD_PFADE[1].stufen.length).toBe(8);
    expect(wf3.stufen.length).toBe(9);
    // Workflow 3 starts with all 4 real entry points (Dateien, Cortex, Woche, Tutor-Startkarte).
    expect(wf3.stufen.slice(0, 4).map((s) => s.id)).toEqual([
      "wf3-1-1-dateien",
      "wf3-1-2-cortex",
      "wf3-1-3-woche",
      "wf3-1-4-startkarte",
    ]);
    // Workflow 1 variant switches live strictly in the Dev Dashboard step definition.
    const anfangStufe = wf1.stufen.find((s) => s.id === "wf1-3-1-anfang");
    const endeStufe = wf1.stufen.find((s) => s.id === "wf1-5-1-ende-varianten");
    expect(anfangStufe?.varianten?.length).toBe(3);
    expect(endeStufe?.varianten?.length).toBe(4);
  });

  it("renders calm in-app check-off animation and direct-question buttons inside HansLeiste (no dev modal)", async () => {
    vi.useFakeTimers();
    let geklickt = false;
    await act(async () => {
      root.render(<TutorFundStreifen ansicht="tutor" />);
      tutorFund.zeigeFund(
        "Lektion vorbereitet",
        [
          { id: "thema", kurz: "Thema", detail: "Elektrostatik" },
          { id: "vorwissen", kurz: "Vorwissen", detail: "Gauß sitzt" },
          { id: "notation", kurz: "Notation", detail: "E, Q_ein" },
        ],
        { autoKompakt: true, aktion: { label: "▶ Öffnen", primaer: true, onClick: () => (geklickt = true) } },
      );
    });
    const el = () => host.querySelector<HTMLElement>('[data-testid="tutor-fund"]')!;
    expect(el().getAttribute("data-stand")).toBe("laeuft");
    expect(el().getAttribute("data-gefunden")).toBe("0");

    await act(async () => vi.advanceTimersByTime(1600));
    expect(el().getAttribute("data-stand")).toBe("fertig");
    expect(el().getAttribute("data-gefunden")).toBe("3");
    const openBtn = [...el().querySelectorAll("button")].find((b) => b.textContent?.includes("Öffnen"))!;
    await act(async () => openBtn.click());
    expect(geklickt).toBe(true);

    // Direct question choice renders inline with 2 buttons.
    let kurz = false;
    await act(async () => {
      tutorFund.zeigeFrage("Warum wächst E linear?", "Größeres Thema.", [
        { label: "Kurz hier erklären", onClick: () => (kurz = true) },
        { label: "Richtige Lektion erstellen", primaer: true, onClick: () => {} },
      ]);
    });
    expect(el().textContent).toContain("Kurz hier erklären");
    const kurzBtn = [...el().querySelectorAll("button")].find((b) => b.textContent?.includes("Kurz hier erklären"))!;
    await act(async () => kurzBtn.click());
    expect(kurz).toBe(true);
  });

  it("renders oral-exam protocol as a clean DevSeiten page and offers Probeprüfung start from Cortex", async () => {
    await act(async () => {
      root.render(<DevSeiten />);
      devSeite.zeige("cortex", "el", null);
    });
    expect(host.querySelector('[data-testid="cortex-probepruefung-btn"]')).not.toBeNull();

    await act(async () => {
      devSeite.zeige("muendlich");
    });
    expect(host.textContent).toContain("Mündliche Probeprüfung · Protokoll");
    expect(host.textContent).toContain("Wacklig");
    expect(host.textContent).toContain("Ins Gehirn übernehmen");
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

    const weiter = () =>
      [...document.querySelectorAll<HTMLButtonElement>(".ds-onboarding footer button")].find((b) =>
        b.textContent?.includes("Weiter") || b.textContent?.includes("Fertig"),
      )!;
    await act(async () => weiter().click());
    await act(async () => weiter().click());
    expect(document.querySelector(".ds-onboarding")?.textContent).toContain("Taschenrechner erlaubt");
    expect(document.querySelector(".ds-onboarding")?.textContent).toContain("Skript / Open-Book erlaubt");
    await act(async () => weiter().click());
    await act(async () => weiter().click());
    await act(async () => weiter().click());

    expect(document.querySelector(".ds-onboarding")).toBeNull();
    expect(host.textContent).toContain("skript-ws26.pdf");
    expect(host.textContent).toContain("jackson-kap1-4.pdf");
    expect(host.textContent).toContain("2 vom Prof · 1 fremd · 2 aufgespart");
  });

  it("prevents known overlaps in CSS and keeps dev overlay banners removed from dev-pfade.css", () => {
    const spielCss = readFileSync("src/dev/spiel/spiel.css", "utf8");
    const latexCss = readFileSync("src/schreiben/latex/latex.css", "utf8");
    const pfadeCss = readFileSync("src/dev/dev-pfade.css", "utf8");

    expect(spielCss).toMatch(/\.spiel-pruefkopf\s*\{[^}]*top:\s*calc\(var\(--s3\)\s*\+\s*var\(--wb-kopf-h/s);
    expect(latexCss).toMatch(/\.latex-oeffnen\s*\{[^}]*z-index:\s*var\(--z-schwebend\)/s);
    expect(pfadeCss).not.toContain(".dev-denk-huelle");
    expect(pfadeCss).not.toContain(".wf-buehne-schleier");
  });
});
