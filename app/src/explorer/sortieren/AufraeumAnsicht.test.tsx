// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Sortierplan, SortierenApi } from "./api";
import { AufraeumAnsicht } from "./AufraeumAnsicht";

let root: Root;
let wurzel: HTMLElement;

afterEach(() => {
  act(() => root?.unmount());
  wurzel?.remove();
  vi.useRealTimers();
});

function render(node: React.ReactElement) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  act(() => root.render(node));
}

function makePlan(overrides: Partial<Sortierplan> = {}): Sortierplan {
  return {
    lauf_id: "lauf-1",
    vault: "v1",
    erstellt_am: "2026-12-19T08:00:00+01:00",
    eintraege: [
      {
        datei: "d1",
        quelle: "Eingang/bl4.pdf",
        ziel: "Optik/Übungen/Blatt 04.pdf",
        art: "uebungsblatt",
        herkunft: null,
        begruendung: "Lokale Regel: Blatt",
        neuer_ordner: true,
        duplikat_von: null,
        freigabe_fehler: null,
        kollision_vorschlag: null,
      },
      {
        datei: "d2",
        quelle: "Eingang/scan_01.pdf",
        ziel: "Optik/scan 01.pdf",
        art: "sonstiges",
        herkunft: null,
        begruendung: "Dateiname gesäubert",
        neuer_ordner: false,
        duplikat_von: "Archiv/scan_01.pdf",
        freigabe_fehler: null,
        kollision_vorschlag: null,
      },
      {
        datei: "d3",
        quelle: "Privat/notiz.pdf",
        ziel: "Optik/notiz.pdf",
        art: "notiz",
        herkunft: null,
        begruendung: "Lokale Regel: .pdf",
        neuer_ordner: false,
        duplikat_von: null,
        freigabe_fehler: 'Quellordner "Privat" erlaubt kein Verschieben (Schalter `verschieben` fehlt)',
        kollision_vorschlag: null,
      },
    ],
    ...overrides,
  };
}

function makeApi(overrides: Partial<SortierenApi> = {}): SortierenApi {
  return {
    planLesen: vi.fn(async () => null),
    planVerwerfen: vi.fn(async () => {}),
    planErstellen: vi.fn(async () => makePlan()),
    anwenden: vi.fn(async () => ({
      lauf_id: "lauf-apply-1",
      verschoben: 2,
      angelegte_ordner: ["Optik/Übungen"],
    })),
    rueckgaengig: vi.fn(async () => ({
      lauf_id: "lauf-apply-1",
      zurueckgeschoben: 2,
      entfernte_ordner: ["Optik/Übungen"],
    })),
    regelnLaden: vi.fn(async () => []),
    regelSpeichern: vi.fn(async (e) => ({
      id: "r-new",
      vault: e.vault,
      muster: e.muster,
      cortex: e.cortex,
      ziel_ordner: e.zielOrdner,
      art: e.art,
      aktiv: true,
    })),
    regelLoeschen: vi.fn(async () => {}),
    ...overrides,
  };
}

function findButton(text: string): HTMLButtonElement | undefined {
  return [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
}

describe("AufraeumAnsicht", () => {
  it("shows empty state with CTA when no open plan exists", async () => {
    const api = makeApi();
    await act(async () => {
      render(<AufraeumAnsicht vault="v1" vaultName="Studium" ordner="Eingang" api={api} />);
    });

    expect(wurzel.textContent).toContain("Keine offenen Sortier-Vorschläge");
    expect(findButton("Vorschlag erstellen")).toBeTruthy();
    expect(findButton("Vorschlag erstellen")?.classList.contains("primaer")).toBe(true);
  });

  it("shows loading state only after 200 ms", async () => {
    vi.useFakeTimers();
    let resolveFn!: (v: Sortierplan | null) => void;
    const api = makeApi({
      planLesen: vi.fn(() => new Promise<Sortierplan | null>((r) => (resolveFn = r))),
    });

    render(<AufraeumAnsicht vault="v1" vaultName="Studium" ordner="Eingang" api={api} />);
    expect(wurzel.textContent).not.toContain("Sortierplan wird geladen");

    await act(async () => {
      vi.advanceTimersByTime(220);
    });
    expect(wurzel.textContent).toContain("Sortierplan wird geladen");

    await act(async () => {
      resolveFn(null);
    });
    expect(wurzel.textContent).toContain("Keine offenen Sortier-Vorschläge");
  });

  it("shows German error state with recovery when plan creation fails", async () => {
    const api = makeApi({
      planErstellen: vi.fn(async () => {
        throw "Ordner-Rechte fehlen";
      }),
    });
    await act(async () => {
      render(<AufraeumAnsicht vault="v1" vaultName="Studium" ordner="Eingang" api={api} />);
    });

    await act(async () => {
      findButton("Vorschlag erstellen")!.click();
    });
    const alert = wurzel.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Ordner-Rechte fehlen");
    expect(findButton("Erneut versuchen")).toBeTruthy();
  });

  it("renders filled plan with badges, editable path, art select, switches, and selection counter", async () => {
    const api = makeApi({ planLesen: vi.fn(async () => makePlan()) });
    await act(async () => {
      render(<AufraeumAnsicht vault="v1" vaultName="Studium" ordner="Eingang" api={api} />);
    });

    expect(wurzel.textContent).toContain("Eingang/bl4.pdf");
    expect(wurzel.textContent).toContain("+ neuer Ordner");
    expect(wurzel.textContent).toContain("Duplikat von Archiv/scan_01.pdf");
    expect(wurzel.textContent).toContain("erlaubt kein Verschieben");
    expect(wurzel.textContent).toContain("2 von 2 wählbaren gewählt");

    // Disabled checkbox for blocked entry
    const boxes = [...wurzel.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes).toHaveLength(3);
    expect(boxes[0].checked).toBe(true);
    expect(boxes[1].checked).toBe(true);
    expect(boxes[2].disabled).toBe(true);
    expect(boxes[2].checked).toBe(false);

    // Exactly one primary button per view (D20)
    expect(wurzel.querySelectorAll("button.primaer")).toHaveLength(1);
    expect(findButton("Ausgewählte anwenden (2)")?.classList.contains("primaer")).toBe(true);

    // Toggle "Keine wählen" / "Alle wählen"
    await act(async () => {
      findButton("Keine wählen")!.click();
    });
    expect(findButton("Ausgewählte anwenden (0)")?.disabled).toBe(true);

    await act(async () => {
      findButton("Alle wählen")!.click();
    });
    expect(findButton("Ausgewählte anwenden (2)")?.disabled).toBe(false);

    // Edit target path and kind of first entry
    const pathInput = wurzel.querySelector<HTMLInputElement>('input[aria-label="Zielpfad für Eingang/bl4.pdf"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(pathInput, "Optik/Blatt 4.pdf");
      pathInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const artSelect = wurzel.querySelector<HTMLSelectElement>('select[aria-label="Art für Eingang/bl4.pdf"]')!;
    await act(async () => {
      artSelect.value = "skript";
      artSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const onGeaendert = vi.fn();
    expect(pathInput.value).toBe("Optik/Blatt 4.pdf");
    expect(artSelect.value).toBe("skript");
    void onGeaendert;
  });

  it("saves a local rule from a proposal row", async () => {
    const api = makeApi({ planLesen: vi.fn(async () => makePlan()) });
    await act(async () => {
      render(<AufraeumAnsicht vault="v1" vaultName="Studium" ordner="Eingang" api={api} />);
    });

    const merkeBtn = wurzel.querySelector<HTMLButtonElement>(
      'button[aria-label="Als Regel merken für Eingang/bl4.pdf"]',
    )!;
    await act(async () => {
      merkeBtn.click();
    });

    const musterInput = wurzel.querySelector<HTMLInputElement>('input[aria-label="Regel-Muster"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(musterInput, "bl4");
      musterInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      findButton("Regel speichern")!.click();
    });

    expect(api.regelSpeichern).toHaveBeenCalledWith({
      vault: "v1",
      muster: "bl4",
      zielOrdner: "Optik/Übungen",
      art: "uebungsblatt",
      cortex: "Optik",
    });
  });

  it("applies selected entries, shows undo banner, and supports full undo", async () => {
    const onGeaendert = vi.fn();
    const api = makeApi({ planLesen: vi.fn(async () => makePlan()) });
    await act(async () => {
      render(
        <AufraeumAnsicht
          vault="v1"
          vaultName="Studium"
          ordner="Eingang"
          api={api}
          onGeaendert={onGeaendert}
        />,
      );
    });

    await act(async () => {
      findButton("Ausgewählte anwenden (2)")!.click();
    });
    expect(api.anwenden).toHaveBeenCalledTimes(1);
    expect(api.anwenden).toHaveBeenCalledWith(expect.objectContaining({ vault: "v1" }), [0, 1]);
    expect(onGeaendert).toHaveBeenCalledTimes(1);
    expect(wurzel.textContent).toContain("2 Dateien einsortiert");
    expect(wurzel.textContent).toContain("1 Ordner angelegt");

    await act(async () => {
      findButton("Alles rückgängig machen")!.click();
    });
    expect(api.rueckgaengig).toHaveBeenCalledWith("v1", "lauf-apply-1");
    expect(onGeaendert).toHaveBeenCalledTimes(2);
    expect(wurzel.textContent).toContain("rückgängig gemacht");
  });

  it("discards the open plan when clicking Abbrechen", async () => {
    const api = makeApi({ planLesen: vi.fn(async () => makePlan()) });
    await act(async () => {
      render(<AufraeumAnsicht vault="v1" vaultName="Studium" ordner="Eingang" api={api} />);
    });

    await act(async () => {
      findButton("Abbrechen")!.click();
    });
    expect(api.planVerwerfen).toHaveBeenCalledTimes(1);
    expect(wurzel.textContent).toContain("Keine offenen Sortier-Vorschläge");
  });

  it("shows empty folder message after proposal run returns no entries when rules exist", async () => {
    const api = makeApi({
      planErstellen: vi.fn(async () => makePlan({ eintraege: [] })),
      regelnLaden: vi.fn(async () => [
        {
          id: "r1",
          vault: "v1",
          muster: "blatt",
          cortex: null,
          ziel_ordner: "Optik",
          art: null,
          aktiv: true,
        },
      ]),
    });
    await act(async () => {
      render(<AufraeumAnsicht vault="v1" vaultName="Studium" ordner="Eingang" api={api} />);
    });
    expect(wurzel.textContent).toContain("Keine offenen Sortier-Vorschläge");

    await act(async () => {
      findButton("Vorschlag erstellen")!.click();
    });
    expect(wurzel.textContent).toContain("Keine unsortierten Dateien in diesem Ordner.");
    expect(wurzel.textContent).not.toContain("Keine offenen Sortier-Vorschläge");
  });

  it("shows missing rules hint instead of empty folder message when 0 active rules exist", async () => {
    const api = makeApi({
      planErstellen: vi.fn(async () => makePlan({ eintraege: [] })),
      regelnLaden: vi.fn(async () => [
        {
          id: "r-inaktiv",
          vault: "v1",
          muster: "alt",
          cortex: null,
          ziel_ordner: "Archiv",
          art: null,
          aktiv: false,
        },
      ]),
    });
    await act(async () => {
      render(<AufraeumAnsicht vault="v1" vaultName="Studium" ordner="Eingang" api={api} />);
    });
    await act(async () => {
      findButton("Vorschlag erstellen")!.click();
    });
    expect(wurzel.textContent).toContain("Keine Sortier-Regeln vorhanden.");
    expect(wurzel.textContent).not.toContain("Keine unsortierten Dateien in diesem Ordner.");
  });

  it("falls back to empty folder message if loading rules fails", async () => {
    const api = makeApi({
      planErstellen: vi.fn(async () => makePlan({ eintraege: [] })),
      regelnLaden: vi.fn(async () => {
        throw "Lesefehler";
      }),
    });
    await act(async () => {
      render(<AufraeumAnsicht vault="v1" vaultName="Studium" ordner="Eingang" api={api} />);
    });
    await act(async () => {
      findButton("Vorschlag erstellen")!.click();
    });
    expect(wurzel.textContent).toContain("Keine unsortierten Dateien in diesem Ordner.");
    expect(wurzel.textContent).not.toContain("Keine Sortier-Regeln vorhanden.");
  });

  it("passes header switch values when creating a proposal", async () => {
    const api = makeApi();
    await act(async () => {
      render(<AufraeumAnsicht vault="v1" vaultName="Studium" ordner="Eingang" api={api} />);
    });

    const switches = [...wurzel.querySelectorAll<HTMLButtonElement>('[role="switch"]')];
    expect(switches).toHaveLength(2);
    // Toggle "Dateinamen säubern" on
    await act(async () => {
      switches[1].click();
    });

    await act(async () => {
      findButton("Vorschlag erstellen")!.click();
    });
    expect(api.planErstellen).toHaveBeenCalledWith({
      vault: "v1",
      ordner: "Eingang",
      verschieben: true,
      dateinamenSaeubern: true,
    });
  });
});
