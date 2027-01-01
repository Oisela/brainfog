import { Channel, invoke } from "@tauri-apps/api/core";
import { lies, schreib } from "../../einstellungen/speicher";

// Shapes of `lern_core::latex` (serde, snake_case); the rules live in the core (L1/L2).
export type VorlageArt = "minimal" | "laborprotokoll" | "hausuebung" | "seminararbeit";
export type CompilerArt = "tectonic" | "latexmk" | "pdflatex";
export type KompilierStatus = "ok" | "fehler" | "kein_compiler" | "zeitueberschreitung" | "abgebrochen";

export type PlotTemplate = "xy_fit" | "histogramm" | "spektrum_peaks" | "mehrfach_vergleich" | "log_bode";
export type FitModell = "linear" | "quadratisch" | "exponentiell" | "potenz" | "gauss" | "lorentz";
export type PruefSiegel = "ok" | "fehler";

export interface AusgeschlossenerPunkt {
  index: number;
  grund: string;
}

export interface PlotSpalten {
  x: string;
  y?: string;
  dx?: string;
  dy?: string;
}

export interface ImportOptionen {
  trenner?: string;
  dezimal?: string;
  ueberspringe_zeilen?: number;
  blatt?: string;
}

export interface PlotSpec {
  version?: number;
  name?: string;
  template: PlotTemplate;
  rohdatei: string;
  spalten: PlotSpalten;
  x_einheit: string;
  y_einheit: string;
  fit?: FitModell;
  excluded_points?: AusgeschlossenerPunkt[];
  titel?: string;
  x_label?: string;
  y_label?: string;
  makro_praefix?: string;
  bins?: number;
  import?: ImportOptionen;
}

export interface ProblemZelle {
  zeile: number;
  spalte: string;
  wert: string;
  grund: string;
}

export interface SpaltenStatistik {
  spalte: string;
  n: number;
  min: number | null;
  max: number | null;
  defekt: number;
}

export interface DatenVorschau {
  trenner: string;
  dezimalzeichen: string;
  encoding: string;
  uebersprungene_zeilen: number;
  spalten: string[];
  einheiten: (string | null)[];
  blaetter: string[];
  gewaehltes_blatt: string | null;
  zeilen: string[][];
  problem_zellen: ProblemZelle[];
  statistik: SpaltenStatistik[];
  gesamt_zeilen: number;
}

export interface ImportBericht {
  trenner: string;
  dezimalzeichen: string;
  encoding: string;
  uebersprungene_zeilen: number;
  n_defekt: number;
  problem_zellen?: ProblemZelle[];
}

export interface UnsicherheitEintrag {
  makro: string;
  wert: number;
  u_a: number;
  u_b: number;
  u_c: number;
  einheit: string;
  type_b_gruende?: string[];
}

export interface PlotProvenance {
  runner_version: string;
  rohdatei_sha256: string;
  spec_sha256: string;
  werte_sha256: string;
  n_punkte: number;
  n_ausgeschlossen: number;
  x_min: number | null;
  x_max: number | null;
  y_min: number | null;
  y_max: number | null;
  chi2_red: number | null;
  freiheitsgrade: number | null;
  pruefsiegel: PruefSiegel;
  fehler: string[];
  import_bericht?: ImportBericht | null;
  dag_knoten?: string[];
  unsicherheiten?: UnsicherheitEintrag[];
}

export interface PythonRuntimeStatus {
  bereit: boolean;
  python_pfad: string | null;
  quelle: string | null;
  version: string | null;
  uv_pfad: string | null;
  pakete_ok: boolean;
  fehlende_pakete: string[];
  hinweis: string | null;
}

export interface PlotAusfuehrungErgebnis {
  ok: boolean;
  pdf_pfad: string;
  werte_tex_pfad: string;
  provenance_pfad: string;
  provenance: PlotProvenance;
  stdout: string;
  stderr: string;
  dauer_ms: number;
}

export interface Abschnitt {
  ebene: number;
  titel: string;
  zeile: number;
}

export interface LogMeldung {
  schwere: "fehler" | "warnung";
  datei: string | null;
  zeile: number | null;
  text: string;
}

export interface LatexProjekt {
  projekt_id: string;
  projekt_ordner: string;
  hauptdatei: string;
  aktive_datei: string;
  inhalt: string;
  dateien: string[];
  gliederung: Abschnitt[];
  pdf_pfad: string | null;
}

export interface KompilierErgebnis {
  status: KompilierStatus;
  ok: boolean;
  dauer_ms: number;
  pdf_pfad: string | null;
  pdf_veraltet: boolean;
  meldungen: LogMeldung[];
  fehler_anzahl: number;
  warnung_anzahl: number;
  hinweis: string | null;
  roh_log: string;
}

/** A place on a PDF page in points, origin top left (SyncTeX). */
export interface PdfStelle {
  seite: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CompilerStatus {
  aktiv: { art: CompilerArt; pfad: string; version: string | null } | null;
  hinweis: string | null;
}

/** Einstellungen › Schreiben › LaTeX (per device): the compiler (`null`: the core picks) and auto build. */
export const latexEinstellung = {
  compiler: (): CompilerArt | null => (lies("lern.latex.compiler") as CompilerArt | null) || null,
  merkeCompiler: (c: CompilerArt | null) => schreib("lern.latex.compiler", c ?? ""),
  auto: () => lies("lern.latex.auto") !== "aus",
  merkeAuto: (an: boolean) => schreib("lern.latex.auto", an ? "an" : "aus"),
};

export interface QuellStelle {
  datei: string;
  zeile: number;
}

/** Commands of `app/src-tauri/src/latex.rs` and `latex_plots.rs`; `pfad` is a `.tex` file or project folder (absolute or vault-relative). */
export const latexApi = {
  anlegen: (zielOrdner: string, titel: string, vorlage: VorlageArt) =>
    invoke<LatexProjekt>("latex_projekt_anlegen", { zielOrdner, titel, vorlage }),
  laden: (pfad: string) => invoke<LatexProjekt>("latex_projekt_laden", { pfad }),
  kompilieren: (pfad: string, hauptdatei: string | null) =>
    invoke<KompilierErgebnis>("latex_kompilieren", { pfad, hauptdatei, compiler: latexEinstellung.compiler() }),
  status: () => invoke<CompilerStatus>("latex_compiler_status"),
  pdfLesen: (pfad: string, hauptdatei: string | null) => invoke<ArrayBuffer>("latex_pdf_lesen", { pfad, hauptdatei }),
  exportieren: (pfad: string, hauptdatei: string | null, zielPfad: string) =>
    invoke<{ pfad: string; bytes: number }>("latex_pdf_exportieren", { pfad, hauptdatei, zielPfad }),
  vorwaerts: (pfad: string, hauptdatei: string | null, datei: string, zeile: number) =>
    invoke<PdfStelle | null>("latex_synctex_vorwaerts", { pfad, hauptdatei, datei, zeile }),
  rueckwaerts: (pfad: string, hauptdatei: string | null, seite: number, x: number, y: number) =>
    invoke<QuellStelle | null>("latex_synctex_rueckwaerts", { pfad, hauptdatei, seite, x, y }),
  /** Reads a Datei-Vault in again, so files the core just wrote get their fixed ID in the tree. */
  einlesen: (vault: string) => invoke<unknown>("dateien_einlesen", { vault, kanal: new Channel() }),
  plotStatus: () => invoke<PythonRuntimeStatus>("latex_plot_status"),
  plotAusfuehren: (projektPfad: string, specRelPfad: string, timeoutS?: number) =>
    invoke<PlotAusfuehrungErgebnis>("latex_plot_ausfuehren", { projektPfad, specRelPfad, timeoutS: timeoutS ?? null }),
  plotProvenanceLesen: (projektPfad: string, plotName: string) =>
    invoke<PlotProvenance>("latex_plot_provenance_lesen", { projektPfad, plotName }),
  datenVorschau: (
    projektPfad: string,
    relPfad: string,
    blatt?: string | null,
    importOptionen?: ImportOptionen | null,
  ) =>
    invoke<DatenVorschau>("latex_daten_vorschau", {
      projektPfad,
      relPfad,
      blatt: blatt ?? null,
      ...(importOptionen ? { importOptionen } : {}),
    }),
  plotSpecSpeichern: (projektPfad: string, specRelPfad: string, spec: PlotSpec) =>
    invoke<void>("latex_plot_spec_speichern", { projektPfad, specRelPfad, spec }),
  plotDateiLesen: (projektPfad: string, relPfad: string) =>
    invoke<string>("latex_plot_datei_lesen", { projektPfad, relPfad }),
};

type PlotApiKeys =
  | "plotStatus"
  | "plotAusfuehren"
  | "plotProvenanceLesen"
  | "datenVorschau"
  | "plotSpecSpeichern"
  | "plotDateiLesen";
type KernLatexApi = Omit<typeof latexApi, PlotApiKeys>;
type PlotLatexApi = Partial<Pick<typeof latexApi, PlotApiKeys>>;
export type LatexApi = KernLatexApi & PlotLatexApi;
