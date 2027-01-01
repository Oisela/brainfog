// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatenVorschau, LatexApi, PlotAusfuehrungErgebnis, PlotSpec } from "./api";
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
    ["0,20", "0,81", "0,02"], // raw line 4 (2 skipped + 1 header + 1)
    ["0,40", "OVL", "0,02"], // raw line 5
    ["0,60", "2,42", "0,03"], // raw line 6
    ["0,80", "NaN", "0,03"], // raw line 7
  ],
  problem_zellen: [
    { zeile: 5, spalte: "T2", wert: "OVL", grund: "Überlauf" },
    { zeile: 7, spalte: "T2", wert: "NaN", grund: "Keine Zahl" },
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
    plotSpecSpeichern: vi.fn(async () => {}),
    plotDateiLesen: vi.fn(async () => "# Meta 1\n# Meta 2\nl;T2;dT2\n0,20;0,81;0,02\n0,40;OVL;0,02\n0,60;2,42;0,03\n0,80;NaN;0,03\n"),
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
  it("persists .plot.json before plotAusfuehren, highlights exact defective rows, and inserts figure + \\Wert (Muss 1 & 5A)", async () => {
    const reihenfolge: string[] = [];
    const api = mockApi({
      plotSpecSpeichern: vi.fn(async () => {
        reihenfolge.push("speichern");
      }),
      plotAusfuehren: vi.fn(async () => {
        reihenfolge.push("ausfuehren");
        return ERGEBNIS_OK;
      }),
    });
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

    expect(api.datenVorschau).toHaveBeenCalledWith("/uni/Labor", "daten/pendel.csv", null, null);
    const meta = document.body.querySelector("[data-testid='plot-meta-hinweis']")!;
    expect(meta.textContent).toContain("2 Kopfzeilen übersprungen");

    // Exact 1-based line mapping: only rows 1 (OVL) and 3 (NaN) are defective, never rows 0 or 2
    const defekte = [...document.body.querySelectorAll("td[data-defekt='true']")];
    expect(defekte.map((td) => td.textContent)).toEqual(["OVL", "NaN"]);

    // Compute & build plot -> must persist spec BEFORE executing
    const rechnenBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rechnen & Plot bauen"),
    )!;
    await act(async () => rechnenBtn.click());
    await warte();

    expect(reihenfolge).toEqual(["speichern", "ausfuehren"]);
    expect(api.plotSpecSpeichern).toHaveBeenCalledWith(
      "/uni/Labor",
      "plots/pendel.plot.json",
      expect.objectContaining({
        rohdatei: "daten/pendel.csv",
        template: "xy_fit",
        spalten: expect.objectContaining({ x: "l", y: "T2" }),
      }),
    );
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

  it("updates 8-row preview live when header lines or delimiter controls change (Muss 3)", async () => {
    const rawCsv = "# Kopf 1\n# Kopf 2\nU [V],I [mA]\n1.0,2.0\n2.0,4.0\n";
    const api = mockApi({
      datenVorschau: vi.fn(async () => ({
        ...VORSCHAU,
        trenner: ";",
        dezimalzeichen: ".",
        uebersprungene_zeilen: 0,
        spalten: ["# Kopf 1"],
        einheiten: [null],
        blaetter: [],
        gewaehltes_blatt: null,
        zeilen: [["# Kopf 2"]],
        problem_zellen: [],
        gesamt_zeilen: 4,
      })),
      plotDateiLesen: vi.fn(async () => rawCsv),
    });

    await act(async () => {
      root.render(
        <PlotDialog
          projektOrdner="/uni/Labor"
          rohdatei="daten/kennlinie.csv"
          latex={api}
          onEinfuegen={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    await warte();

    // Initially wrong delimiter/header -> 1 column "# Kopf 1"
    expect([...document.body.querySelectorAll("table th")].map((th) => th.textContent)).toEqual(["#", "# Kopf 1"]);

    // Click Kopfzeilen "+" twice and switch delimiter to ","
    const plus = document.body.querySelector<HTMLButtonElement>("button[aria-label='Kopfzeilen erhöhen']")!;
    await act(async () => {
      plus.click();
      plus.click();
    });
    const trennerSel = document.body.querySelector<HTMLSelectElement>("select[aria-label='Trenner']")!;
    await act(async () => {
      trennerSel.value = ",";
      trennerSel.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // Live-updated headers and data rows!
    expect(document.body.querySelector("[data-testid='plot-meta-hinweis']")!.textContent).toContain("2 Kopfzeilen übersprungen");
    expect([...document.body.querySelectorAll("table th")].map((th) => th.textContent)).toEqual([
      "#",
      "U [V] [V]",
      "I [mA] [mA]",
    ]);
    const zellen = [...document.body.querySelectorAll("table tbody td")].map((td) => td.textContent);
    expect(zellen).toEqual(["0", "1.0", "2.0", "1", "2.0", "4.0"]);
  });

  it("stops before plotAusfuehren if saving spec fails, enforces excluded_points rationale, and pre-fills initialSpec", async () => {
    const api = mockApi({
      plotSpecSpeichern: vi.fn(async () => {
        throw new Error("Schreibfehler: Platte voll");
      }),
    });
    const initialSpec: PlotSpec = {
      version: 1,
      name: "spektrum",
      template: "spektrum_peaks",
      rohdatei: "daten/b.csv",
      spalten: { x: "l", y: "T2" },
      x_einheit: "nm",
      y_einheit: "cts",
      fit: "gauss",
      titel: "Gespeicherter Titel",
    };

    await act(async () => {
      root.render(
        <PlotDialog
          projektOrdner="/uni/Labor"
          rohdatei="daten/b.csv"
          specPfad="plots/spektrum.plot.json"
          initialSpec={initialSpec}
          latex={api}
          onEinfuegen={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    await warte();

    // Verify initialSpec values are pre-filled (Muss 5B)
    expect(document.body.querySelector<HTMLSelectElement>("select[aria-label='Vorlage']")!.value).toBe("spektrum_peaks");
    expect(document.body.querySelector<HTMLSelectElement>("select[aria-label='Fit-Modell']")!.value).toBe("gauss");

    // Add excluded point without rationale -> submit disabled
    const addBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("+ Punkt ausschließen"),
    )!;
    await act(async () => addBtn.click());
    const rechnenBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rechnen & Plot bauen"),
    ) as HTMLButtonElement;
    expect(rechnenBtn.disabled).toBe(true);

    // Fill rationale -> submit enabled -> save fails -> plotAusfuehren NOT called
    const grundInput = document.body.querySelector<HTMLInputElement>("input[aria-label='Begründung 1']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(grundInput, "Sensor übersteuert");
      grundInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => rechnenBtn.click());
    await warte();

    expect(api.plotAusfuehren).not.toHaveBeenCalled();
    const siegel = document.body.querySelector("[data-testid='plot-dialog-siegel']")!;
    expect(siegel.getAttribute("data-siegel")).toBe("fehler");
    expect(siegel.textContent).toContain("Schreibfehler: Platte voll");
  });
});
