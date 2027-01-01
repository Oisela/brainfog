import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { DatenVorschau, PlotProvenance } from "./api";
import {
  bauePlotFigureBlock,
  bauePlotSpec,
  bewertePlotSiegel,
  gesamtPlotStatus,
  hatWerteTex,
  istPlotVeraltet,
  leseWerteMakros,
  parsePlotSpec,
  parseRohdatenVorschau,
  plotNameAusSpec,
  plotSpecsAus,
  problemZellenIndexSet,
  projektBasisOrdner,
  projektDateiPfad,
  pruefeExcludedPoints,
  pruefsiegelKurztext,
  rohdateienAus,
  sha256Hex,
  siegelLabel,
  standardSpecPfad,
} from "./plotDaten";

const PROV_OK: PlotProvenance = {
  runner_version: "1.0.0",
  rohdatei_sha256: "abc",
  spec_sha256: "def",
  werte_sha256: "ghi",
  n_punkte: 12,
  n_ausgeschlossen: 1,
  x_min: 0.1,
  x_max: 1.2,
  y_min: 0.4,
  y_max: 4.8,
  chi2_red: 1.04,
  freiheitsgrade: 10,
  pruefsiegel: "ok",
  fehler: [],
};

describe("plotDaten", () => {
  it("filters raw data files, plot specs, and werte.tex cleanly", () => {
    const dateien = [
      "main.tex",
      "daten/pendel.csv",
      "daten/spektrum.xlsx",
      "daten/notiz.md",
      "daten/messung.tsv",
      "daten/roh.txt",
      "plots/pendel.plot.json",
      "plots/pendel.pdf",
      "generiert/werte.tex",
    ];
    expect(rohdateienAus(dateien)).toEqual([
      "daten/messung.tsv",
      "daten/pendel.csv",
      "daten/roh.txt",
      "daten/spektrum.xlsx",
    ]);
    expect(plotSpecsAus(dateien)).toEqual(["plots/pendel.plot.json"]);
    expect(plotNameAusSpec("plots/pendel.plot.json")).toBe("pendel");
    expect(standardSpecPfad("daten/Versuch 1.csv")).toBe("plots/Versuch_1.plot.json");
    expect(hatWerteTex(dateien)).toBe(true);
    expect(hatWerteTex(["main.tex"])).toBe(false);
  });

  it("derives Windows-safe non-canonical project paths (Muss 4)", () => {
    const basis = projektBasisOrdner("C:\\Users\\demo\\Pendel\\main.tex", "main.tex", "\\\\?\\C:\\Users\\demo\\Pendel");
    expect(basis).toBe("C:/Users/demo/Pendel");
    expect(projektDateiPfad(basis, "generiert/werte.tex")).toBe("C:/Users/demo/Pendel/generiert/werte.tex");
  });

  it("computes bit-exact SHA-256 and detects stale plots when CSV or spec changes (Muss 2)", async () => {
    for (const sample of ["", "l;T2\n0.5;2.0\n", "Messung: äöüß Ω ± 0,04"]) {
      const expected = createHash("sha256").update(sample, "utf8").digest("hex");
      expect(await sha256Hex(sample)).toBe(expected);
    }
    const specRaw = JSON.stringify({ template: "xy_fit", rohdatei: "daten/pendel.csv", spalten: { x: "l", y: "T2" } });
    const csvAlt = "l;T2\n0.5;2.0\n";
    const csvNeu = "l;T2\n0.5;2.5\n";
    const prov: PlotProvenance = {
      ...PROV_OK,
      spec_sha256: await sha256Hex(specRaw),
      rohdatei_sha256: await sha256Hex(csvAlt),
    };
    expect(await istPlotVeraltet(prov, specRaw, csvAlt)).toBe(false);
    expect(await istPlotVeraltet(prov, specRaw, csvNeu)).toBe(true);
    expect(await istPlotVeraltet(prov, specRaw + " ", csvAlt)).toBe(true);
    expect(parsePlotSpec(specRaw)?.rohdatei).toBe("daten/pendel.csv");
  });

  it("maps 1-based raw line numbers in problem_zellen to exact 0-based preview rows (Muss 5)", () => {
    const vorschau: DatenVorschau = {
      trenner: ";",
      dezimalzeichen: ",",
      encoding: "UTF-8",
      uebersprungene_zeilen: 3,
      spalten: ["l", "T2"],
      einheiten: ["m", "s^2"],
      blaetter: [],
      gewaehltes_blatt: null,
      zeilen: [
        ["0,2", "OVL"], // raw line 5 (3 skipped + 1 header + 1)
        ["0,4", "1,6"], // raw line 6
        ["0,6", "2,4"], // raw line 7
        ["0,8", "3,2"], // raw line 8
        ["1,0", "4,0"], // raw line 9
      ],
      problem_zellen: [{ zeile: 5, spalte: "T2", wert: "OVL", grund: "Überlauf" }],
      statistik: [],
      gesamt_zeilen: 5,
    };
    const set = problemZellenIndexSet(vorschau);
    expect([...set]).toEqual(["0:1"]);
    expect(set.has("3:1")).toBe(false);
    expect(set.has("4:1")).toBe(false);
  });

  it("re-parses raw delimited data live when header lines, delimiter, or decimal change (Muss 3)", () => {
    const raw = "# Gerät A\n# Datum 2027\nl [m],T2 [s^2]\n0.2,0.8\n0.4,OVL\n";
    const falsch = parseRohdatenVorschau(raw, { kopfzeilen: 0, trenner: ";", dezimal: "." });
    expect(falsch.spalten).toEqual(["# Gerät A"]);

    const richtig = parseRohdatenVorschau(raw, { kopfzeilen: 2, trenner: ",", dezimal: "." });
    expect(richtig.uebersprungene_zeilen).toBe(2);
    expect(richtig.spalten).toEqual(["l [m]", "T2 [s^2]"]);
    expect(richtig.einheiten).toEqual(["m", "s^2"]);
    expect(richtig.zeilen).toEqual([
      ["0.2", "0.8"],
      ["0.4", "OVL"],
    ]);
    expect(richtig.problem_zellen).toEqual([{ zeile: 5, spalte: "T2 [s^2]", wert: "OVL", grund: "Keine Zahl" }]);
    expect([...problemZellenIndexSet(richtig)]).toEqual(["1:1"]);
  });

  it("evaluates 3-color verification seals and overall status (DE + EN)", () => {
    expect(bewertePlotSiegel(PROV_OK, false, null)).toBe("ok");
    expect(bewertePlotSiegel(PROV_OK, true, null)).toBe("veraltet");
    expect(bewertePlotSiegel(null, false, null)).toBe("veraltet");
    expect(bewertePlotSiegel({ ...PROV_OK, pruefsiegel: "fehler", fehler: ["Einheit ungültig"] }, false, null)).toBe("fehler");
    expect(bewertePlotSiegel(PROV_OK, false, "Timeout")).toBe("fehler");

    expect(gesamtPlotStatus([])).toBeNull();
    expect(gesamtPlotStatus([{ specPfad: "a", name: "a", stand: "ok", provenance: PROV_OK, fehlerText: null }])).toBe("ok");
    expect(
      gesamtPlotStatus([
        { specPfad: "a", name: "a", stand: "ok", provenance: PROV_OK, fehlerText: null },
        { specPfad: "b", name: "b", stand: "veraltet", provenance: null, fehlerText: null },
      ]),
    ).toBe("veraltet");
    expect(
      gesamtPlotStatus([
        { specPfad: "a", name: "a", stand: "veraltet", provenance: null, fehlerText: null },
        { specPfad: "b", name: "b", stand: "fehler", provenance: null, fehlerText: "err" },
      ]),
    ).toBe("fehler");

    expect(siegelLabel("ok", "de")).toBe("✓ Rechenkern · aktuell");
    expect(siegelLabel("veraltet", "de")).toBe("⟳ Veraltet");
    expect(siegelLabel("fehler", "de")).toBe("! Rechenfehler");
    expect(siegelLabel("ok", "en")).toBe("✓ Compute core · current");
    expect(siegelLabel("veraltet", "en")).toBe("⟳ Outdated");
    expect(siegelLabel("fehler", "en")).toBe("! Compute error");

    expect(pruefsiegelKurztext(PROV_OK, "de")).toBe("12/13 Punkte · Einheiten ok · χ²_red = 1,04");
    expect(pruefsiegelKurztext(PROV_OK, "en")).toBe("12/13 points · Units ok · χ²_red = 1.04");
  });

  it("parses \\newcommand macros with nested braces from generiert/werte.tex", () => {
    const tex = [
      "% AUTOGENERATED — DO NOT EDIT",
      "% \\newcommand{\\Ignoriert}{\\SI{0}{m}}",
      "\\newcommand{\\FockGNull}{\\SI{9.81 \\pm 0.04}{\\meter\\per\\second\\squared}}",
      "\\providecommand{\\PendelChiRed}{\\num{1.04}}",
      "\\newcommand{\\FockGNull}{\\SI{1.00}{m}}",
    ].join("\n");
    const makros = leseWerteMakros(tex);
    expect(makros).toHaveLength(2);
    expect(makros[0]).toEqual({
      name: "FockGNull",
      befehl: "\\FockGNull",
      rohWert: "\\SI{9.81 \\pm 0.04}{\\meter\\per\\second\\squared}",
      detail: "9.81 ± 0.04 meterpersecondsquared",
    });
    expect(makros[1]).toEqual({
      name: "PendelChiRed",
      befehl: "\\PendelChiRed",
      rohWert: "\\num{1.04}",
      detail: "1.04",
    });
  });

  it("validates excluded points and builds PlotSpec and figure blocks", () => {
    expect(pruefeExcludedPoints([])).toBe(true);
    expect(pruefeExcludedPoints([{ index: 3, grund: "Messgerät übersteuert" }])).toBe(true);
    expect(pruefeExcludedPoints([{ index: 3, grund: "   " }])).toBe(false);
    expect(pruefeExcludedPoints([{ index: -1, grund: "negativ" }])).toBe(false);

    const spec = bauePlotSpec({
      name: "pendel",
      template: "xy_fit",
      rohdatei: "daten/pendel.csv",
      xSpalte: "l",
      ySpalte: "T2",
      dySpalte: "dT2",
      xEinheit: "m",
      yEinheit: "s^2",
      fit: "linear",
      excludedPoints: [{ index: 2, grund: "Ausreißer durch Stoß" }],
      importOptionen: { trenner: ";", dezimal: ",", ueberspringe_zeilen: 2 },
    });
    expect(spec.spalten).toEqual({ x: "l", y: "T2", dy: "dT2" });
    expect(spec.fit).toBe("linear");
    expect(spec.excluded_points).toEqual([{ index: 2, grund: "Ausreißer durch Stoß" }]);
    expect(spec.import).toEqual({ trenner: ";", dezimal: ",", ueberspringe_zeilen: 2 });

    const block = bauePlotFigureBlock("plots/pendel.plot.json", "Fadenpendel", ["\\FockGNull"], "de");
    expect(block).toContain("\\begin{figure}[htbp]");
    expect(block).toContain("\\includegraphics[width=0.85\\linewidth]{plots/pendel.pdf}");
    expect(block).toContain("\\caption{Fadenpendel (\\FockGNull)}");
    expect(block).toContain("\\label{fig:pendel}");
    expect(block).toContain("\\end{figure}");
  });
});
