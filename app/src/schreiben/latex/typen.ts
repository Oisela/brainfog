import type { KiStand, SchreibMarken, SchreibZaehlung } from "../api";
import type { UeberStand } from "../coach";
import type { Rand } from "../CoachZeile";
import type { Stufe } from "../stufe";

/** Status of the LaTeX compiler run. */
export type KompilierStand = "bereit" | "laeuft" | "ok" | "fehler";

/** Three-way layout switch for the LaTeX workspace. */
export type LatexLayout = "editor" | "split" | "pdf";

/** Built-in template identifiers plus custom saved templates. */
export type LatexVorlageId = "leer" | "laborprotokoll" | "uebungsabgabe" | "wissenschaftlich" | `eigen-${string}`;

export interface LatexProjekt {
  id: string;
  name: string;
  ordner: string;
  hauptdatei: string;
  vorlageId?: LatexVorlageId;
  zuletztKompiliert?: string;
  dauerSek?: number;
  /** True when the displayed PDF comes from an earlier successful run. */
  veraltet?: boolean;
}

export interface LatexDatei {
  pfad: string;
  name: string;
  ordner?: string;
  art: "tex" | "bib" | "bild" | "sonst";
  istHauptdatei?: boolean;
}

export interface LatexGliederungPunkt {
  id: string;
  ebene: 1 | 2 | 3;
  titel: string;
  datei: string;
  zeile: number;
  seite: number;
}

export interface LatexFehler {
  id: string;
  schwere: "fehler" | "warnung";
  datei: string;
  zeile: number;
  meldung: string;
  kontext?: string;
}

/** One clickable block on a rendered preview page (for SyncTeX forward/backward jumps). */
export interface LatexPdfBlock {
  id: string;
  art: "titel" | "ueberschrift" | "absatz" | "formel" | "tabelle" | "literatur";
  text: string;
  untertitel?: string;
  datei: string;
  zeileVon: number;
  zeileBis: number;
  tabellenZeilen?: string[][];
}

export interface LatexPdfSeite {
  nummer: number;
  bloecke: LatexPdfBlock[];
}

export interface LatexAuftragPunkt {
  id: string;
  text: string;
  erledigt: boolean;
  hinweis?: string;
}

export interface LatexUebWort {
  wort: string;
  richtig: string;
  anzahl: number;
}

/** Props passed through to the shared CoachZeile and optional Coach margin. */
export interface LatexCoachProps {
  stufe: Stufe;
  onStufe: (s: Stufe) => void;
  zaehlung: SchreibZaehlung | null;
  marken: SchreibMarken | null;
  ki?: KiStand | null;
  rand?: Rand;
  onRand?: (r: Exclude<Rand, null>) => void;
  verlangt?: string | null;
  uebenAnzahl?: number | null;
  ueber?: UeberStand | null;
  onUeberdenken?: () => void;
  wort?: string | null;
  wortFehler?: string | null;
  onWortStimmt?: () => void;
  onSpringe?: () => void;
  /** Optional assignment checklist for the collapsible Auftrag margin. */
  auftragTitel?: string;
  auftragPunkte?: LatexAuftragPunkt[];
  /** Optional practice words for the collapsible Üben margin. */
  uebenWoerter?: LatexUebWort[];
  /** Currently selected coach mark for inline hint/repair feedback. */
  aktiveMarkeIndex?: number | null;
  onMarkeKorrigieren?: (index: number) => void;
}

export interface LatexVorlage {
  id: LatexVorlageId;
  titel: string;
  kurz: string;
  dateien: string[];
  istEigen?: boolean;
  inhaltBeispiel?: string;
}

export interface LatexNeuEingabe {
  name: string;
  zielordner: string;
  vorlageId: LatexVorlageId;
}

export interface LatexArbeitsflaecheProps {
  projekt: LatexProjekt | null;
  dateien: LatexDatei[];
  aktiveDatei: string;
  onDateiWaehlen: (pfad: string) => void;
  onHauptdateiAendern?: (pfad: string) => void;
  onBildHinzufuegen?: () => void;
  gliederung: LatexGliederungPunkt[];
  aktiverText: string;
  onTextAendern: (text: string) => void;
  /** Raw compiled PDF bytes when provided by the backend (pdf.js integration). */
  pdfBytes?: Uint8Array | null;
  /** Structured preview pages used when rendering interactive SyncTeX preview blocks. */
  pdfVorschauSeiten?: LatexPdfSeite[];
  kompilierStand: KompilierStand;
  /** True when neither Tectonic nor a system TeX compiler is available. */
  compilerFehlt?: boolean;
  fehlerListe: LatexFehler[];
  rohLog?: string;
  autoBuild: boolean;
  onAutoBuildWechsel: (an: boolean) => void;
  coachProps: LatexCoachProps;
  onKompilieren: () => void;
  onVorwaertsSprung: (zeile: number) => void;
  onRueckwaertsSprung: (datei: string, zeile: number) => void;
  onExportPdf: () => void;
  onFehlerAnTutor: (fehler: LatexFehler) => void;
  onNeuesProjekt?: () => void;
  onTectonicInstallieren?: () => void;
  onSystemTexKonfigurieren?: () => void;
  onZitatEinfuegen?: () => void;
  hervorgehobeneZeile?: number | null;
  hervorgehobenerPdfBlockId?: string | null;
  statusHinweis?: string | null;
}
