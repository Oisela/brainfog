// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CortexDurchsicht } from "../../../typen/CortexDurchsicht";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { CortexDetailAnsicht } from "./CortexDetailAnsicht";

vi.mock("../brett/api", () => ({
  whiteboardsListe: vi.fn(async () => []),
  whiteboardOeffnen: vi.fn(async () => ({})),
}));

vi.mock("../brett/lektion", () => ({
  vorbereitungApi: { offene: vi.fn(async () => []) },
  lektionFenster: { oeffne: vi.fn() },
}));

vi.mock("../layout/navigation", () => ({
  useNavigation: () => ({ geheZu: vi.fn() }),
}));

function beispielDurchsicht(): CortexDurchsicht {
  return {
    gespeichert: true,
    hinweise: [],
    angaben: {
      art: "fach",
      hauptskriptum: "id-skript",
      altpruefungen: [{ datei: "id-alt1", von: "gleich" }],
      aufgespart: ["id-alt1"],
      hilfsmittel: ["cheatsheet"],
      notation: [{ symbol: "E", bedeutung: "Feldstärke", einheit: "V/m" }],
    },
    dateien: [
      { kennung: "id-skript", pfad: "Elektrostatik/skript.pdf", art: "skript" },
      { kennung: "id-blatt1", pfad: "Elektrostatik/blatt-01.pdf", art: "uebungsblatt" },
      { kennung: "id-alt1", pfad: "Elektrostatik/klausur-2024.pdf", art: "altpruefung" },
      { kennung: "id-notiz", pfad: "Elektrostatik/merkzettel.md", art: "notiz" },
    ],
  };
}

describe("CortexDetailAnsicht (Cortex v2 Zentrale)", () => {
  let wurzel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    setzeAppSprache("de");
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
  });

  afterEach(async () => {
    setzeAppSprache("de");
    await act(async () => root.unmount());
    wurzel.remove();
  });

  it("shows overall progress bar, multi-source badges, chapter materials and pre-generate/update actions", async () => {
    const onVorab = vi.fn();
    const onWb = vi.fn();
    const api = {
      cortexDurchsehen: vi.fn(async () => beispielDurchsicht()),
      cortexEinrichten: vi.fn(async () => ({})),
    };

    await act(async () => {
      root.render(
        <CortexDetailAnsicht
          cortex={{ id: "ordner-cortex:v1:Elektrostatik", vaultId: "v1", ordner: "Elektrostatik", dateien: [] }}
          api={api}
          onZurueck={vi.fn()}
          themen={[
            { id: "t-gauss", titel: "Gaußscher Satz", kapitel: 1, kapitelTitel: "Felder", stand: "allein" },
            { id: "t-pot", titel: "Elektrisches Potential", kapitel: 2, kapitelTitel: "Potential", stand: "offen" },
          ]}
          aufgaben={[
            { id: "a1", titel: "Aufgabe 1a", pruefung: "id-blatt1", themaId: "t-pot", stand: "offen" },
            { id: "a2", titel: "Klausuraufgabe 1", pruefung: "id-alt1", themaId: "t-gauss", stand: "allein" },
          ]}
          whiteboards={[
            { id: "wb-gauss", titel: "Tafel Gauß", themaId: "t-gauss" },
            { id: "wb-frei", titel: "Freie Skizze" },
          ]}
          lektionen={[
            { id: "l-gauss", titel: "Lektion Gauß", themaId: "t-gauss", status: "bereit" },
          ]}
          notizen={[{ id: "n1", titel: "Gedanke Potential", gedanke: true }]}
          vorlesungen={[{ id: "v1", titel: "VL 01 Elektrostatik" }]}
          onVorabGenerieren={onVorab}
          onWhiteboardOeffnen={onWb}
        />,
      );
    });

    // Calm overall progress bar: 2 done (t-gauss + a2) of 5 (2 topics + 2 exercises + 1 lesson) => 40%
    expect(wurzel.querySelector('[data-testid="cortex-fortschritt-text"]')?.textContent).toContain("40 %");
    expect(wurzel.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("40");

    // Multi-source overview badges
    expect(wurzel.querySelector('[data-testid="cortex-quelle-typ-pdf"]')?.textContent).toContain("3");
    expect(wurzel.querySelector('[data-testid="cortex-quelle-typ-notiz"]')?.textContent).toContain("1");
    expect(wurzel.querySelector('[data-testid="cortex-quelle-typ-sprache"]')?.textContent).toContain("2");
    expect(wurzel.querySelector('[data-testid="cortex-quelle-typ-whiteboard"]')?.textContent).toContain("2");

    // Chapter mode active by default: whiteboards & lessons attached under topic + Weitere fallback
    const gaussPunkt = wurzel.querySelector('[data-testid="cortex-punkt-t-gauss"]')!;
    expect(gaussPunkt.textContent).toContain("Tafel Gauß");
    expect(gaussPunkt.textContent).toContain("Lektion Gauß");
    expect(wurzel.querySelector('[data-testid="cortex-punkt-__weitere__"]')?.textContent).toContain("Freie Skizze");

    // Topic with existing lesson shows "Lektion updaten"; topic without shows "Vorab generieren"
    const updateBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-punkt-update-t-gauss"]')!;
    const vorabBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-punkt-vorab-t-pot"]')!;
    expect(updateBtn.textContent).toBe("Lektion updaten");
    expect(vorabBtn.textContent).toBe("Vorab generieren");

    await act(async () => updateBtn.click());
    expect(onVorab).toHaveBeenCalledWith(
      expect.objectContaining({ id: "t-gauss", titel: "Gaußscher Satz", istUpdate: true, lektionId: "l-gauss" }),
    );

    await act(async () => vorabBtn.click());
    expect(onVorab).toHaveBeenCalledWith(
      expect.objectContaining({ id: "t-pot", titel: "Elektrisches Potential", istUpdate: false }),
    );

    // Whiteboard click opens whiteboard callback
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-wb-wb-gauss"]')!.click());
    expect(onWb).toHaveBeenCalledWith("wb-gauss");

    // Switch to "Nach Aufgaben & Probeprüfungen" working mode
    const modusAufgaben = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-modus-aufgaben"]')!;
    await act(async () => modusAufgaben.click());
    expect(modusAufgaben.getAttribute("aria-pressed")).toBe("true");

    const eintraege = [...wurzel.querySelectorAll('[data-testid^="cortex-aufgabe-gruppe-"]')];
    expect(eintraege.map((el) => el.getAttribute("data-testid"))).toEqual([
      "cortex-aufgabe-gruppe-id-alt1",
      "cortex-aufgabe-gruppe-id-blatt1",
    ]);
    // Reserved exam badge & linked sub-topics under sheet
    expect(eintraege[0].textContent).toContain("Aufgespart");
    expect(eintraege[1].textContent).toContain("Aufgabe 1a");
    expect(eintraege[1].textContent).toContain("Elektrisches Potential");

    // Every rendered button has title and aria-label
    for (const b of wurzel.querySelectorAll<HTMLButtonElement>("button")) {
      expect(b.getAttribute("title")?.trim().length).toBeGreaterThan(0);
      expect(b.getAttribute("aria-label")?.trim().length).toBeGreaterThan(0);
    }
  });

  it("renders full English labels when app language is set to en", async () => {
    setzeAppSprache("en");
    const api = {
      cortexDurchsehen: vi.fn(async () => beispielDurchsicht()),
      cortexEinrichten: vi.fn(async () => ({})),
    };

    await act(async () => {
      root.render(
        <CortexDetailAnsicht
          cortex={{ id: "ordner-cortex:v1:Elektrostatik", vaultId: "v1", ordner: "Elektrostatik", dateien: [] }}
          api={api}
          onZurueck={vi.fn()}
          themen={[{ id: "t1", titel: "Gauss Law" }]}
          whiteboards={[]}
          lektionen={[]}
        />,
      );
    });

    expect(wurzel.querySelector('[data-testid="cortex-modus-kapitel"]')?.textContent).toBe("By chapters");
    expect(wurzel.querySelector('[data-testid="cortex-modus-aufgaben"]')?.textContent).toBe("By exercises & mock exams");
    expect(wurzel.querySelector('[data-testid="cortex-punkt-vorab-t1"]')?.textContent).toBe("Pre-generate");
    expect(wurzel.querySelector('[data-testid="cortex-quelle-typ-notiz"]')?.textContent).toContain("Notes");
  });
});
