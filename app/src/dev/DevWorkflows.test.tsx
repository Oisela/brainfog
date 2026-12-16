// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Statusleiste } from "../layout/Statusleiste";
import { TutorFundStreifen } from "../tutor/frei/tutorFund.platz";
import { tutorFund } from "../tutor/frei/tutorFund";
import { Abfrage, BEISPIEL } from "./spiel/Abfragen";
import { DevSeiten, devSeite } from "./spiel/DevSeiten";
import { KachelPopup, kachelPopup } from "./spiel/KachelPopup";
import { matrixPlaetze } from "./spiel/raster";
import { LatexArbeitsplatz } from "../schreiben/latex/LatexArbeitsplatz";
import { STANDARD_PFADE } from "./DevPfade";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("6 A→B Workflows, Statusleiste check-off, Matrix-Raster, Pop-up Kacheln & 2×2 Feynman (16. 12.)", () => {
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
      kachelPopup.schliesse();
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
    expect(wf3.stufen.slice(0, 4).map((s) => s.id)).toEqual([
      "wf3-1-1-dateien",
      "wf3-1-2-cortex",
      "wf3-1-3-woche",
      "wf3-1-4-startkarte",
    ]);
    const anfangStufe = wf1.stufen.find((s) => s.id === "wf1-3-1-anfang");
    const endeStufe = wf1.stufen.find((s) => s.id === "wf1-5-1-ende-varianten");
    expect(anfangStufe?.varianten?.length).toBe(3);
    expect(endeStufe?.varianten?.length).toBe(4);
  });

  it("renders preparation check-off animation UP TOP in Statusleiste and keeps direct-question reply in HansLeiste", async () => {
    vi.useFakeTimers();
    await act(async () => {
      root.render(
        <>
          <Statusleiste onWaehle={() => {}} />
          <TutorFundStreifen ansicht="tutor" />
        </>,
      );
      tutorFund.zeigeFund("Lektion", [
        { id: "thema", kurz: "Thema", detail: "Elektrostatik" },
        { id: "vorwissen", kurz: "Vorwissen", detail: "Gauß sitzt" },
        { id: "notation", kurz: "Notation", detail: "E, Q_ein" },
      ]);
    });
    // Check-off renders ONLY in top Statusleiste, NOT in HansLeiste.
    const oben = () => host.querySelector<HTMLElement>('[data-testid="status-tutor-fund"]')!;
    expect(oben()).not.toBeNull();
    expect(host.querySelector('[data-testid="tutor-fund-frage"]')).toBeNull();
    expect(oben().getAttribute("data-stand")).toBe("laeuft");

    await act(async () => vi.advanceTimersByTime(1600));
    expect(oben().getAttribute("data-stand")).toBe("fertig");
    expect(oben().getAttribute("data-gefunden")).toBe("3");

    // Direct question renders inline in HansLeiste with 2 buttons.
    let kurz = false;
    await act(async () => {
      tutorFund.zeigeFrage("Warum wächst E linear?", "Größeres Thema.", [
        { label: "Kurz hier erklären", onClick: () => (kurz = true) },
        { label: "Richtige Lektion erstellen", primaer: true, onClick: () => {} },
      ]);
    });
    const frage = host.querySelector<HTMLElement>('[data-testid="tutor-fund-frage"]')!;
    expect(frage).not.toBeNull();
    const kurzBtn = [...frage.querySelectorAll("button")].find((b) => b.textContent?.includes("Kurz hier erklären"))!;
    await act(async () => kurzBtn.click());
    expect(kurz).toBe(true);
  });

  it("computes fixed Matrix-Raster cell coordinates with uniform padding and zero overlap", () => {
    const m = matrixPlaetze(2, 2, [
      { col: 0, row: 0, spanB: 1, spanH: 2 },
      { col: 1, row: 0, spanB: 1, spanH: 2 },
      { col: 2, row: 0, spanB: 2, spanH: 2 },
    ]);
    expect(m.spalten).toBe(4);
    expect(m.zeilen).toBe(2);
    // Uniform padding (3) on every side so no tile touches the raster border.
    expect(m.kisten[0].x).toBe(5);
    expect(m.kisten[0].y).toBe(5);
    expect(m.kisten[2].x + m.kisten[2].b + 3).toBe(m.rahmen.x + m.rahmen.b);
    expect(m.kisten[2].y + m.kisten[2].h + 3).toBe(m.rahmen.y + m.rahmen.h);
  });

  it("renders Einstieg & Gehirn KachelPopups and 2×2 Feynman with multiple questions + live transcript", async () => {
    vi.useFakeTimers();
    await act(async () => {
      root.render(
        <>
          <KachelPopup />
          <Abfrage d={BEISPIEL.feynman} />
        </>,
      );
    });
    // Feynman shows 3 guiding questions + expandable 1.1 follow-up + live transcript button in 2 columns.
    expect(host.querySelectorAll(".abf-feynman-frage").length).toBe(3);
    expect(host.querySelector(".abf-feynman-sub")?.textContent).toContain("1.1");
    const sprechBtn = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Frage 1 einsprechen"))!;
    await act(async () => sprechBtn.click());
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toContain("geschlossene Fläche");

    // Gehirn pop-up asks "Was willst du lernen?" first, then animates all 4 brain updates to "fertig".
    await act(async () => kachelPopup.oeffne("gehirn"));
    expect(document.querySelector('[data-testid="gehirn-lernwahl"]')).not.toBeNull();
    const uebernehmen = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Ins Gehirn übernehmen"))!;
    await act(async () => uebernehmen.click());
    const liste = () => document.querySelector<HTMLElement>('[data-testid="gehirn-update-liste"]')!;
    expect(liste()).not.toBeNull();
    expect(liste().getAttribute("data-stand")).toBe("laeuft");
    await act(async () => vi.advanceTimersByTime(2200));
    expect(liste().getAttribute("data-stand")).toBe("fertig");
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
    expect(host.textContent).toContain("Ins Gehirn übernehmen");
  });

  it("prevents known overlaps in CSS and keeps dev overlay banners removed from dev-pfade.css", () => {
    const spielCss = readFileSync("src/dev/spiel/spiel.css", "utf8");
    const latexCss = readFileSync("src/schreiben/latex/latex.css", "utf8");
    const pfadeCss = readFileSync("src/dev/dev-pfade.css", "utf8");

    expect(spielCss).toMatch(/\.spiel-pruefkopf\s*\{[^}]*top:\s*calc\(var\(--s3\)\s*\+\s*var\(--wb-kopf-h/s);
    expect(spielCss).toMatch(/\.spiel-kachel-inhalt\s*\{[^}]*overflow:\s*hidden;/s);
    expect(latexCss).toMatch(/\.latex-oeffnen\s*\{[^}]*z-index:\s*var\(--z-schwebend\)/s);
    expect(pfadeCss).not.toContain(".dev-denk-huelle");
    expect(pfadeCss).not.toContain(".wf-buehne-schleier");
  });

  it("renders Overleaf-style LatexArbeitsplatz with multi-file folders, outline and safe non-accidental close", async () => {
    let aktiv = "main.tex";
    let geschlossen = false;
    const dateien = [
      { pfad: "main.tex", inhalt: "\\section{Einstieg}\nHallo" },
      { pfad: "kapitel/01-gauss.tex", inhalt: "\\subsection{Ansatz}\n$\\vec E$" },
    ];
    await act(async () => {
      root.render(
        <LatexArbeitsplatz
          titel="main.tex"
          quelle={dateien[0].inhalt}
          aendern={() => {}}
          dateien={dateien}
          aktiveDatei={aktiv}
          onDateiWaehlen={(p) => (aktiv = p)}
          vorschau={<div>PDF</div>}
          status="bereit"
          von={null}
          zu={() => (geschlossen = true)}
        />,
      );
    });
    expect(host.textContent).toContain("kapitel/");
    expect(host.textContent).toContain("01-gauss.tex");
    expect(host.textContent).toContain("Einstieg");
    const kapBtn = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "01-gauss.tex")!;
    await act(async () => kapBtn.click());
    expect(aktiv).toBe("kapitel/01-gauss.tex");
    // Clicking inside the workspace never closes it accidentally.
    await act(async () => {
      host.querySelector(".latex-platz")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    expect(geschlossen).toBe(false);
  });
});
