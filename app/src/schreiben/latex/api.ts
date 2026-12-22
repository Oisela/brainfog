import { Channel, invoke } from "@tauri-apps/api/core";
import { lies, schreib } from "../../einstellungen/speicher";

// Shapes of `lern_core::latex` (serde, snake_case); the rules live in the core (L1/L2).
export type VorlageArt = "minimal" | "laborprotokoll" | "hausuebung" | "seminararbeit";
export type CompilerArt = "tectonic" | "latexmk" | "pdflatex";
export type KompilierStatus = "ok" | "fehler" | "kein_compiler" | "zeitueberschreitung" | "abgebrochen";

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

export interface VorlageInfo {
  art: VorlageArt;
  name: string;
  beschreibung: string;
  hauptdatei: string;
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

/** Commands of `app/src-tauri/src/latex.rs`; `pfad` is a `.tex` file or project folder (absolute or vault-relative). */
export const latexApi = {
  anlegen: (zielOrdner: string, titel: string, vorlage: VorlageArt) =>
    invoke<LatexProjekt>("latex_projekt_anlegen", { zielOrdner, titel, vorlage }),
  laden: (pfad: string) => invoke<LatexProjekt>("latex_projekt_laden", { pfad }),
  kompilieren: (pfad: string, hauptdatei: string | null) =>
    invoke<KompilierErgebnis>("latex_kompilieren", { pfad, hauptdatei, compiler: latexEinstellung.compiler() }),
  status: () => invoke<CompilerStatus>("latex_compiler_status"),
  pruefen: () => invoke<CompilerStatus>("latex_compiler_pruefen"),
  gliederung: (quelle: string) => invoke<Abschnitt[]>("latex_gliederung", { quelle }),
  vorlagen: () => invoke<VorlageInfo[]>("latex_vorlagen"),
  pdfLesen: (pfad: string, hauptdatei: string | null) => invoke<ArrayBuffer>("latex_pdf_lesen", { pfad, hauptdatei }),
  exportieren: (pfad: string, hauptdatei: string | null, zielPfad: string) =>
    invoke<{ pfad: string; bytes: number }>("latex_pdf_exportieren", { pfad, hauptdatei, zielPfad }),
  vorwaerts: (pfad: string, hauptdatei: string | null, datei: string, zeile: number) =>
    invoke<PdfStelle | null>("latex_synctex_vorwaerts", { pfad, hauptdatei, datei, zeile }),
  rueckwaerts: (pfad: string, hauptdatei: string | null, seite: number, x: number, y: number) =>
    invoke<QuellStelle | null>("latex_synctex_rueckwaerts", { pfad, hauptdatei, seite, x, y }),
  /** Reads a Datei-Vault in again, so files the core just wrote get their fixed ID in the tree. */
  einlesen: (vault: string) => invoke<unknown>("dateien_einlesen", { vault, kanal: new Channel() }),
};

export type LatexApi = typeof latexApi;
