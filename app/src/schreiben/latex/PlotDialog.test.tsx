// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatenVorschau, LatexApi, PlotAusfuehrungErgebnis } from "./api";
import { PlotDialog } from "./PlotDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VORSCHAU: DatenVorschau = {
  trenner: ";",
  dezimalzeichen: ",",
  encoding: "UTF-8",
  uebersprungene_zeilen: 2,
  spalten: ["l", "T2", "dT2"],
  einheiten: ["m", "s^2", "s^2"],
  blaetter: ["Messung1", "Kalibrierung"],
  gewaehltes_blatt: "Messung1",
  zeilen: [
    ["0,20", "0,81", "0,02"],
    ["0,40", "OVL", "0,02"],
    ["0,60", "2,42", "0,03"],
    ["0,80", "NaN", "0,03"],
  ],
  problem_zellen: [
    { zeile: 1, spalte: "T2", wert: "OVL", grund: "Überlauf" },
    { zeile: 3, spalte: "T2", wert: "NaN", grund: "Keine Zahl" },
  ],
  statistik: [],
  gesamt_zeilen: 12,
};

const ERGEBNIS_OK: PlotAusfuehrungErgebnis = {
  ok: true,
  pdf_pfad: "/uni/Labor/plots/pendel.pdf",
  werte_tex_pfad: "/uni/Labor/generiert/werte.tex",
  provenance_pfad: "/uni/Labor/plots/pendel.provenance.json",
  provenance: {
    runner_version: "1.0.0",
    rohdatei_sha256: "a",
    spec_sha256: "b",
    werte_sha256: "c",
    n_punkte: 12,
    n_ausgeschlossen: 0,
    x_min: 0.2,
    x_max: 1.0,
    y_min: 0.8,
    y_max: 4.0,
    chi2_red: 1.04,
    freiheitsgrade: 10,
    pruefsiegel: "ok",
    fehler: [],
    unsicherheiten: [
      { makro: "FockGNull", wert: 9.81, u_a: 0.03, u_b: 0.02, u_c: 0.04, einheit: "m/s^2" },
    ],
  },
  stdout: "",
  stderr: "",
  dauer_ms: 420,
};

function mockApi(overrides: Partial<LatexApi> = {}): LatexApi {
  return {
    anlegen: vi.fn(),
    laden: vi.fn(),
    kompilieren: vi.fn(),
    status: vi.fn(),
    pdfLesen: vi.fn(),
    exportieren: vi.fn(),
    vorwaerts: vi.fn(),
    rueckwaerts: vi.fn(),
    einlesen: vi.fn(),
    datenVorschau: vi.fn(async () => VORSCHAU),
    plotAusfuehren: vi.fn(async () => ERGEBNIS_OK),
    plotProvenanceLesen: vi.fn(),
    plotStatus: vi.fn(),
    ...overrides,
  } as LatexApi;
}

const warte = (ms = 0) => act(() => new Promise((r) => setTimeout(r, ms)));

let el: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});

afterEach(() => {
  act(() => root.unmount());
  el.remove();
  vi.restoreAllMocks();
});

describe("PlotDialog", () => {
  it("loads 8-row preview, highlights NaN/OVL cells, adjusts controls, computes plot, and inserts figure + \\Wert", async () => {
    const api = mockApi();
    const onEinfuegen = vi.fn();
    const onSchliessen = vi.fn();
    const onErgebnis = vi.fn();

    await act(async () => {
      root.render(
        <PlotDialog
          projektOrdner="/uni/Labor"
          rohdatei="daten/pendel.csv"
          latex={api}
          onErgebnis={onErgebnis}
          onEinfuegen={onEinfuegen}
          onSchliessen={onSchliessen}
        />,
      );
    });
    await warte();

    expect(api.datenVorschau).toHaveBeenCalledWith("/uni/Labor", "daten/pendel.csv", null);
    const meta = document.body.querySelector("[data-testid='plot-meta-hinweis']")!;
    expect(meta.textContent).toContain("2 Kopfzeilen übersprungen");

    // NaN and OVL cells are marked yellow via data-defekt="true"
    const defekte = [...document.body.querySelectorAll("td[data-defekt='true']")];
    expect(defekte.map((td) => td.textContent)).toContain("OVL");
    expect(defekte.map((td) => td.textContent)).toContain("NaN");

    // Adjust header lines stepper
    const plus = document.body.querySelector<HTMLButtonElement>("button[aria-label='Kopfzeilen erhöhen']")!;
    await act(async () => plus.click());
    expect(document.body.querySelector("[data-testid='plot-kopfzeilen']")!.textContent).toBe("3");

    // Switch Excel sheet triggers new preview fetch
    const blattSelect = document.body.querySelector<HTMLSelectElement>("select[aria-label='Excel-Blatt']")!;
    await act(async () => {
      blattSelect.value = "Kalibrierung";
      blattSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await warte();
    expect(api.datenVorschau).toHaveBeenCalledWith("/uni/Labor", "daten/pendel.csv", "Kalibrierung");

    // Compute & build plot
    const rechnenBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rechnen & Plot bauen"),
    )!;
    await act(async () => rechnenBtn.click());
    await warte();

    expect(api.plotAusfuehren).toHaveBeenCalledWith("/uni/Labor", "plots/pendel.plot.json");
    expect(onErgebnis).toHaveBeenCalledTimes(1);

    const siegel = document.body.querySelector("[data-testid='plot-dialog-siegel']")!;
    expect(siegel.getAttribute("data-siegel")).toBe("ok");
    expect(siegel.textContent).toContain("✓ Rechenkern · aktuell");
    expect(siegel.textContent).toContain("12/12 Punkte · Einheiten ok · χ²_red = 1,04");

    // 1-click insert into editor
    const einfuegenBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Plot + \\Wert einfügen"),
    )!;
    await act(async () => einfuegenBtn.click());

    expect(onEinfuegen).toHaveBeenCalledTimes(1);
    const block = onEinfuegen.mock.calls[0][0] as string;
    expect(block).toContain("\\begin{figure}");
    expect(block).toContain("\\includegraphics[width=0.85\\linewidth]{plots/pendel.pdf}");
    expect(block).toContain("\\FockGNull");
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });

  it("enforces mandatory rationale for excluded_points and surfaces compute errors", async () => {
    const api = mockApi({
      plotAusfuehren: vi.fn(async () => {
        throw new Error("Einheit inkompatibel: m vs s");
      }),
    });

    await act(async () => {
      root.render(
        <PlotDialog
          projektOrdner="/uni/Labor"
          rohdatei="daten/pendel.csv"
          latex={api}
          onEinfuegen={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    await warte();

    // Add excluded point without rationale -> submit disabled + alert shown
    const addBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("+ Punkt ausschließen"),
    )!;
    await act(async () => addBtn.click());

    const rechnenBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rechnen & Plot bauen"),
    ) as HTMLButtonElement;
    expect(rechnenBtn.disabled).toBe(true);
    expect(document.body.textContent).toContain("Jeder ausgeschlossene Messpunkt braucht eine Begründung.");

    // Fill rationale -> submit enabled
    const grundInput = document.body.querySelector<HTMLInputElement>("input[aria-label='Begründung 1']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(grundInput, "Sensor übersteuert");
      grundInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(rechnenBtn.disabled).toBe(false);

    // Run compute -> error seal shown
    await act(async () => rechnenBtn.click());
    await warte();
    const siegel = document.body.querySelector("[data-testid='plot-dialog-siegel']")!;
    expect(siegel.getAttribute("data-siegel")).toBe("fehler");
    expect(siegel.textContent).toContain("! Rechenfehler");
    expect(siegel.textContent).toContain("Einheit inkompatibel");
  });
});
