// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as pruefungApi from "./api";
import { AltpruefungImportDialog } from "./AltpruefungImportDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  altpruefungImportVorschau: vi.fn(),
  altpruefungImportSpeichern: vi.fn(),
  ausblickMitLuecken: vi.fn(),
}));

let wurzel: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
});

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
});

function setValue(el: HTMLInputElement | HTMLTextAreaElement, wert: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, wert);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("AltpruefungImportDialog", () => {
  it("shows empty state for outlook gaps and saves an imported exam", async () => {
    vi.mocked(pruefungApi.ausblickMitLuecken).mockResolvedValue([]);
    vi.mocked(pruefungApi.altpruefungImportVorschau).mockImplementation(async (e) => ({
      ...e,
      aufgaben: e.aufgespart ? e.aufgaben.map((a) => ({ ...a, titel: "", text: null })) : e.aufgaben,
    }));
    vi.mocked(pruefungApi.altpruefungImportSpeichern).mockResolvedValue({
      id: "P-NEW",
      pfad: "pruefungen/P-NEW.md",
      pruefung: { id: "P-NEW", unberuehrt: true },
    });
    const onImportiert = vi.fn();
    const onSchliessen = vi.fn();

    await act(async () =>
      root.render(
        <AltpruefungImportDialog fachId="F1" onImportiert={onImportiert} onSchliessen={onSchliessen} />,
      ),
    );
    await act(async () => {});

    expect(document.body.textContent).toContain("Noch keine Ausblick-Daten");

    const titel = document.body.querySelector<HTMLInputElement>('[data-testid="import-titel"]')!;
    await act(async () => setValue(titel, "Klausur SS 2026"));

    const aufgespart = document.body.querySelector<HTMLInputElement>('[data-testid="import-aufgespart"]')!;
    await act(async () => aufgespart.click());

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="import-vorschau-btn"]')!.click();
    });
    expect(pruefungApi.altpruefungImportVorschau).toHaveBeenCalledWith(
      expect.objectContaining({ fach: "F1", titel: "Klausur SS 2026", aufgespart: true }),
    );
    expect(document.body.textContent).toContain("Aufgespart-Modus aktiv");

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="import-speichern-btn"]')!.click();
    });
    expect(pruefungApi.altpruefungImportSpeichern).toHaveBeenCalledWith(
      expect.objectContaining({ fach: "F1", titel: "Klausur SS 2026", aufgespart: true }),
    );
    expect(onImportiert).toHaveBeenCalledTimes(1);
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });

  it("renders Ausblick × Gehirn-Lücken including top_hebel badge", async () => {
    vi.mocked(pruefungApi.ausblickMitLuecken).mockResolvedValue([
      {
        thema: "T1",
        titel: "Tunneleffekt",
        einordnung: "oft",
        pruefungen: 4,
        punkte: 55,
        uebungen: 2,
        zuletzt: "2026-01-10",
        koennen: "kaum",
        gewissheit: "unsicher",
        knoten: 3,
        kaum: 2,
        wackelig: 1,
        sitzt: 0,
        belege_allein: 0,
        belege_gesamt: 1,
        top_hebel: true,
      },
    ]);

    await act(async () =>
      root.render(<AltpruefungImportDialog fachId="F1" onImportiert={vi.fn()} onSchliessen={vi.fn()} />),
    );
    await act(async () => {});

    expect(document.body.textContent).toContain("Tunneleffekt");
    expect(document.body.textContent).toContain("Top-Hebel");
    expect(document.body.textContent).toContain("kaum");
  });

  it("shows loading state only after 200 ms and displays error state with retry", async () => {
    vi.useFakeTimers();
    try {
      let rejectGaps!: (err: unknown) => void;
      vi.mocked(pruefungApi.ausblickMitLuecken).mockImplementation(
        () => new Promise((_, rej) => (rejectGaps = rej)),
      );

      await act(async () =>
        root.render(<AltpruefungImportDialog fachId="F1" onImportiert={vi.fn()} onSchliessen={vi.fn()} />),
      );
      expect(document.body.textContent).not.toContain("Lücken werden geladen");

      await act(async () => {
        vi.advanceTimersByTime(250);
      });
      expect(document.body.textContent).toContain("Lücken werden geladen");

      await act(async () => {
        rejectGaps(new Error("Vault nicht lesbar"));
      });
      expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("Vault nicht lesbar");
    } finally {
      vi.useRealTimers();
    }
  });

  it("accepts German decimal comma in points without producing NaN", async () => {
    vi.mocked(pruefungApi.ausblickMitLuecken).mockResolvedValue([]);
    vi.mocked(pruefungApi.altpruefungImportVorschau).mockImplementation(async (e) => e);
    vi.mocked(pruefungApi.altpruefungImportSpeichern).mockResolvedValue({
      id: "P-COMMA",
      pfad: "pruefungen/P-COMMA.md",
      pruefung: { id: "P-COMMA", unberuehrt: false },
    });

    await act(async () =>
      root.render(<AltpruefungImportDialog fachId="F1" onImportiert={vi.fn()} onSchliessen={vi.fn()} />),
    );
    await act(async () => {});

    const titel = document.body.querySelector<HTMLInputElement>('[data-testid="import-titel"]')!;
    const punkte = document.body.querySelector<HTMLInputElement>('input[aria-label="Punkte Aufgabe 1"]')!;
    await act(async () => {
      setValue(titel, "Klausur Komma");
      setValue(punkte, "7,5");
    });

    expect(punkte.value).toBe("7,5");
    expect(punkte.value).not.toBe("NaN");

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="import-vorschau-btn"]')!.click();
    });
    expect(pruefungApi.altpruefungImportVorschau).toHaveBeenCalledWith(
      expect.objectContaining({
        aufgaben: [expect.objectContaining({ punkte: 7.5 })],
      }),
    );

    await act(async () => setValue(punkte, "abc"));
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="import-speichern-btn"]')!.click();
    });
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("gültige Punkte");
    expect(pruefungApi.altpruefungImportSpeichern).not.toHaveBeenCalled();
  });

  it("validates pdf_seite as text without producing NaN", async () => {
    vi.mocked(pruefungApi.ausblickMitLuecken).mockResolvedValue([]);
    vi.mocked(pruefungApi.altpruefungImportVorschau).mockImplementation(async (e) => e);

    await act(async () =>
      root.render(<AltpruefungImportDialog fachId="F1" onImportiert={vi.fn()} onSchliessen={vi.fn()} />),
    );
    await act(async () => {});

    const seite = document.body.querySelector<HTMLInputElement>('input[aria-label="Seite Aufgabe 1"]')!;
    await act(async () => setValue(seite, "abc"));
    expect(seite.value).toBe("abc");
    expect(seite.value).not.toBe("NaN");

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="import-vorschau-btn"]')!.click();
    });
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("positive Seitenzahl");
    expect(pruefungApi.altpruefungImportVorschau).not.toHaveBeenCalled();

    await act(async () => setValue(seite, "3"));
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="import-vorschau-btn"]')!.click();
    });
    expect(pruefungApi.altpruefungImportVorschau).toHaveBeenCalledWith(
      expect.objectContaining({
        aufgaben: [expect.objectContaining({ pdf_seite: 3 })],
      }),
    );
  });
});
