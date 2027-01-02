// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CortexDurchsicht } from "../../../typen/CortexDurchsicht";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { CortexDetailAnsicht } from "./CortexDetailAnsicht";

const mocks = vi.hoisted(() => ({
  whiteboardOeffnen: vi.fn(),
  geheZu: vi.fn(),
  tutorBrettZustand: vi.fn((): { brett?: string } | null => null),
  tutorBrettSetze: vi.fn(),
  freiFrisch: vi.fn(async () => undefined),
  planLies: vi.fn(async () => undefined),
  planStand: vi.fn((): { ablauf: string } | null => null),
}));

vi.mock("../brett/api", () => ({
  whiteboardsListe: vi.fn(async () => []),
  whiteboardOeffnen: (...args: unknown[]) => mocks.whiteboardOeffnen(...args),
}));

vi.mock("../brett/lektion", () => ({
  vorbereitungApi: { offene: vi.fn(async () => []) },
  lektionFenster: { oeffne: vi.fn() },
  plan: { lies: mocks.planLies, stand: mocks.planStand },
}));

vi.mock("../brett/seite", () => ({
  tutorBrett: {
    zustand: () => mocks.tutorBrettZustand(),
    setze: (...args: unknown[]) => mocks.tutorBrettSetze(...args),
  },
}));

vi.mock("../tutor/frei/steuerung", () => ({
  freiSteuerung: {
    frisch: () => mocks.freiFrisch(),
  },
}));

vi.mock("../layout/navigation", () => ({
  useNavigation: () => ({ geheZu: mocks.geheZu }),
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

  it("opens whiteboards via default Tutor flow (tutorBrett.setze + freiSteuerung.frisch + double-click lock + error)", async () => {
    mocks.whiteboardOeffnen.mockReset();
    mocks.geheZu.mockReset();
    mocks.tutorBrettSetze.mockReset();
    mocks.freiFrisch.mockReset();
    mocks.planLies.mockReset();
    mocks.planStand.mockReturnValue(null);

    let loeseWb!: (wert: { id: string; titel: string; cortex: string }) => void;
    mocks.whiteboardOeffnen.mockImplementationOnce(
      () => new Promise((resolve) => {
        loeseWb = resolve;
      }),
    );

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
          themen={[{ id: "t-gauss", titel: "Gaußscher Satz" }]}
          whiteboards={[{ id: "wb-1", titel: "Tafel Gauß", themaId: "t-gauss" }]}
          lektionen={[]}
        />,
      );
    });

    const wbBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-wb-wb-1"]')!;
    // Trigger two rapid clicks while pending: second click is blocked.
    await act(async () => {
      wbBtn.click();
      wbBtn.click();
    });
    expect(mocks.whiteboardOeffnen).toHaveBeenCalledTimes(1);
    expect(wbBtn.disabled).toBe(true);
    expect(mocks.geheZu).not.toHaveBeenCalled();

    await act(async () => {
      loeseWb({ id: "wb-1", titel: "Tafel Gauß", cortex: "Elektrostatik" });
    });
    expect(mocks.tutorBrettSetze).toHaveBeenCalledWith({ art: "brett", brett: "wb-1", titel: "Tafel Gauß" });
    expect(mocks.freiFrisch).toHaveBeenCalledTimes(1);
    expect(mocks.geheZu).toHaveBeenCalledWith("tutor");
    expect(wbBtn.disabled).toBe(false);

    // Error path: shows alert and does not navigate
    mocks.geheZu.mockClear();
    mocks.whiteboardOeffnen.mockRejectedValueOnce(new Error("Board nicht lesbar"));
    await act(async () => {
      wbBtn.click();
    });
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Board nicht lesbar");
    expect(mocks.geheZu).not.toHaveBeenCalled();
  });

  it("reuses materialGruppen in Aufgaben mode (passes lektionId & datei) and aligns probepruefung labels", async () => {
    const onVorab = vi.fn();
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
          themen={[{ id: "t-gauss", titel: "Gaußscher Satz", datei: "Elektrostatik/skript.pdf" }]}
          pruefungen={[
            { id: "pp-1", titel: "Probeprüfung 1", art: "probepruefung", aufgespart: false, themenIds: ["t-gauss"] },
          ]}
          aufgaben={[]}
          whiteboards={[]}
          lektionen={[
            // Matched only via normalized title (no themaId / themaTitel)
            { id: "lek-99", titel: "Vertiefung Gaussscher Satz", status: "bereit", datei: "Elektrostatik/kap1.pdf" },
          ]}
          onVorabGenerieren={onVorab}
        />,
      );
    });

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-modus-aufgaben"]')!.click();
    });

    // Soll 3: probepruefung with aufgespart: false uses Probeprüfung aria-label and title
    const startBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-aufgabe-start-pp-1"]')!;
    expect(startBtn.getAttribute("aria-label")).toContain("Probeprüfung starten");
    expect(startBtn.getAttribute("title")).toContain("Probeprüfung");

    // Muss 2: linked sub-topic finds lesson via materialGruppen and passes lektionId + datei
    const unterpunktBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-unterpunkt-pp-1-t-gauss"]')!;
    expect(unterpunktBtn.textContent).toContain("Lektion updaten");
    await act(async () => unterpunktBtn.click());
    expect(onVorab).toHaveBeenCalledWith({
      id: "t-gauss",
      titel: "Gaußscher Satz",
      istUpdate: true,
      lektionId: "lek-99",
      datei: "Elektrostatik/kap1.pdf",
    });
  });

  it("groups chapter mode by subject chapters & PDF TOC with per-chapter progress bars and clickable exercises (#3603)", async () => {
    const onVorab = vi.fn();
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
            { id: "t-pot", titel: "Elektrisches Potential", kapitel: 2, stand: "offen" },
          ]}
          aufgaben={[
            { id: "a-g1", titel: "Blatt 1, 1a", pruefung: "id-blatt1", nr: "1a", themaId: "t-gauss", stand: "allein" },
          ]}
          whiteboards={[{ id: "wb-1", titel: "Skizze Feld", themaId: "t-gauss" }]}
          lektionen={[]}
          skriptToc={[
            { titel: "1. Elektrische Felder", ebene: 1, von: 1, bis: 24 },
            { titel: "2. Potential und Spannung", ebene: 1, von: 25, bis: 48 },
            { titel: "3. Magnetostatik", ebene: 1, von: 49, bis: 80 },
          ]}
          onVorabGenerieren={onVorab}
        />,
      );
    });

    // Chapter 1: 2 of 2 done (t-gauss + a-g1) => 100%, with TOC page range S. 1–24
    const kap1 = wurzel.querySelector('[data-testid="cortex-kapitel-gruppe-kap-1"]')!;
    expect(kap1.textContent).toContain("1 · Felder");
    expect(kap1.textContent).toContain("S. 1–24");
    expect(wurzel.querySelector('[data-testid="cortex-kapitel-fortschritt-kap-1"]')?.textContent).toContain("100 % (2/2)");
    expect(kap1.querySelector('[data-testid="cortex-aufgabe-a-g1"]')?.textContent).toContain("Blatt 1, 1a");

    // Chapter 2 gets missing title enriched from TOC ("2. Potential und Spannung")
    const kap2 = wurzel.querySelector('[data-testid="cortex-kapitel-gruppe-kap-2"]')!;
    expect(kap2.textContent).toContain("2. Potential und Spannung");
    expect(wurzel.querySelector('[data-testid="cortex-kapitel-fortschritt-kap-2"]')?.textContent).toContain("0 % (0/1)");

    // Chapter 3 from PDF TOC without vault topics yet renders with chapter-level pre-generate button
    const toc3 = wurzel.querySelector('[data-testid="cortex-kapitel-gruppe-toc-3"]')!;
    expect(toc3.textContent).toContain("3. Magnetostatik");
    expect(toc3.textContent).toContain("S. 49–80");
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-kapitel-vorab-toc-3"]')!.click());
    expect(onVorab).toHaveBeenCalledWith(
      expect.objectContaining({ id: "toc-3", titel: "3. Magnetostatik", istUpdate: false, datei: "Elektrostatik/skript.pdf" }),
    );
  });

  it("merges vorbereitungApi.offene() with passed lektionen prop and matches folder name via passtCortexName (#3603)", async () => {
    const lektionMod = await import("../brett/lektion");
    vi.mocked(lektionMod.vorbereitungApi.offene).mockResolvedValueOnce([
      {
        id: "vorb-1",
        wunsch: { cortex: "Quantenmechanik", was: "Wellenfunktion" },
        ergebnis: null,
        fehler: null,
      } as unknown as import("../../../typen/Vorbereitung").Vorbereitung,
    ]);
    const api = {
      cortexDurchsehen: vi.fn(async () => beispielDurchsicht()),
      cortexEinrichten: vi.fn(async () => ({})),
    };

    await act(async () => {
      root.render(
        <CortexDetailAnsicht
          cortex={{ id: "ordner-cortex:v1:10-Quantenmechanik", vaultId: "v1", ordner: "10-Quantenmechanik", dateien: [] }}
          api={api}
          onZurueck={vi.fn()}
          themen={[{ id: "t-wf", titel: "Wellenfunktion", kapitel: 1 }]}
          lektionen={[{ id: "vault-l1", titel: "Lektion Operatoren", status: "bereit" }]}
          whiteboards={[]}
        />,
      );
    });

    expect(wurzel.querySelector('[data-testid="cortex-lektion-vault-l1"]')).not.toBeNull();
    expect(wurzel.querySelector('[data-testid="cortex-lektion-vorb-1"]')?.textContent).toContain("Wird vorbereitet");
  });
});


