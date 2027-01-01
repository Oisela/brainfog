import { leseAppSprache, uebersetze, type AppSprache } from "../../einstellungen/appSprache";
import type {
  AusgeschlossenerPunkt,
  FitModell,
  ImportOptionen,
  PlotProvenance,
  PlotSpec,
  PlotTemplate,
} from "./api";

const ROHDATEI_MUSTER = /^daten\/.+\.(csv|tsv|xlsx|txt)$/i;
const PLOT_SPEC_MUSTER = /^plots\/(.+)\.plot\.json$/i;

export type PlotSiegelStand = "ok" | "veraltet" | "fehler";

export interface PlotEintragStatus {
  specPfad: string;
  name: string;
  stand: PlotSiegelStand;
  provenance: PlotProvenance | null;
  fehlerText: string | null;
}

export interface WerteMakro {
  /** Macro name without leading backslash, e.g. `FockGNull`. */
  name: string;
  /** Full LaTeX command with leading backslash, e.g. `\FockGNull`. */
  befehl: string;
  /** Raw LaTeX definition body, e.g. `\SI{9.81 \pm 0.04}{\meter\per\second\squared}`. */
  rohWert: string;
  /** Compact human-readable preview shown in CodeMirror autocomplete. */
  detail: string;
}

/** Extracts raw measurement files under `daten/` (`.csv`, `.tsv`, `.xlsx`, `.txt`). */
export function rohdateienAus(dateien: readonly string[]): string[] {
  return dateien.filter((d) => ROHDATEI_MUSTER.test(d)).sort();
}

/** Extracts declarative plot specs under `plots/*.plot.json`. */
export function plotSpecsAus(dateien: readonly string[]): string[] {
  return dateien.filter((d) => PLOT_SPEC_MUSTER.test(d)).sort();
}

/** Extracts the stem name of a `plots/<name>.plot.json` path. */
export function plotNameAusSpec(specPfad: string): string {
  const m = PLOT_SPEC_MUSTER.exec(specPfad);
  if (m) return m[1];
  return specPfad.replace(/^.*\//, "").replace(/\.plot\.json$/i, "");
}

/** Derives a safe `plots/<stem>.plot.json` path for a raw file under `daten/`. */
export function standardSpecPfad(rohdatei: string): string {
  const basis = rohdatei
    .replace(/^daten\//i, "")
    .replace(/\.(csv|tsv|xlsx|txt)$/i, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `plots/${basis || "plot"}.plot.json`;
}

/** Returns whether `generiert/werte.tex` is present in the project file list. */
export function hatWerteTex(dateien: readonly string[]): boolean {
  return dateien.some((d) => d === "generiert/werte.tex");
}

/** Computes the 3-color verification seal state for a plot. */
export function bewertePlotSiegel(
  provenance: PlotProvenance | null,
  veraltet: boolean,
  fehlerText: string | null,
): PlotSiegelStand {
  if (fehlerText || provenance?.pruefsiegel === "fehler" || (provenance?.fehler.length ?? 0) > 0) {
    return "fehler";
  }
  if (!provenance || veraltet) return "veraltet";
  return "ok";
}

/** Aggregates individual plot states into one header badge state (`fehler` > `veraltet` > `ok`). */
export function gesamtPlotStatus(eintraege: readonly PlotEintragStatus[]): PlotSiegelStand | null {
  if (eintraege.length === 0) return null;
  if (eintraege.some((e) => e.stand === "fehler")) return "fehler";
  if (eintraege.some((e) => e.stand === "veraltet")) return "veraltet";
  return "ok";
}

/** Localized 3-color verification seal label (always icon + text, never color alone). */
export function siegelLabel(stand: PlotSiegelStand, sprache: AppSprache = leseAppSprache()): string {
  if (stand === "ok") return uebersetze(sprache, "✓ Rechenkern · aktuell", "✓ Compute core · current");
  if (stand === "veraltet") return uebersetze(sprache, "⟳ Veraltet", "⟳ Outdated");
  return uebersetze(sprache, "! Rechenfehler", "! Compute error");
}

function fmtZahl(n: number, sprache: AppSprache): string {
  const s = Math.abs(n) >= 100 || (Math.abs(n) > 0 && Math.abs(n) < 0.01) ? n.toExponential(2) : n.toFixed(2);
  return sprache === "en" ? s : s.replace(".", ",");
}

/** Formats the non-AI verification seal summary from a provenance record. */
export function pruefsiegelKurztext(p: PlotProvenance, sprache: AppSprache = leseAppSprache()): string {
  const gesamt = p.n_punkte + p.n_ausgeschlossen;
  const teile = [
    `${p.n_punkte}/${gesamt} ${uebersetze(sprache, "Punkte", "points")}`,
    p.pruefsiegel === "ok"
      ? uebersetze(sprache, "Einheiten ok", "Units ok")
      : uebersetze(sprache, "Prüfung fehlgeschlagen", "Verification failed"),
  ];
  if (p.chi2_red !== null && Number.isFinite(p.chi2_red)) {
    teile.push(`χ²_red = ${fmtZahl(p.chi2_red, sprache)}`);
  }
  return teile.join(" · ");
}

/** Reads a balanced `{...}` group starting at `start` (pointing at `{`), returning inner text and next index. */
function leseKlammerGruppe(text: string, start: number): { inhalt: string; ende: number } | null {
  if (text[start] !== "{") return null;
  let tiefe = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length) {
      i++;
      continue;
    }
    if (c === "{") tiefe++;
    else if (c === "}") {
      tiefe--;
      if (tiefe === 0) return { inhalt: text.slice(start + 1, i), ende: i + 1 };
    }
  }
  return null;
}

/** Converts a `\SI{val}{unit}` / `\num{val}` macro body into a compact readable preview. */
function formatiereMakroVorschau(roh: string): string {
  const sauber = roh.trim();
  const siMatch = /^\\(?:SI|qty)\s*\{/.exec(sauber);
  if (siMatch) {
    const g1 = leseKlammerGruppe(sauber, siMatch[0].length - 1);
    if (g1) {
      let pos = g1.ende;
      while (pos < sauber.length && /\s/.test(sauber[pos])) pos++;
      const g2 = leseKlammerGruppe(sauber, pos);
      const wert = g1.inhalt.replace(/\\pm/g, "±").replace(/\s+/g, " ").trim();
      const einheit = g2 ? g2.inhalt.replace(/\\([a-zA-Z]+)/g, "$1").trim() : "";
      return einheit ? `${wert} ${einheit}` : wert;
    }
  }
  const numMatch = /^\\num\s*\{/.exec(sauber);
  if (numMatch) {
    const g1 = leseKlammerGruppe(sauber, numMatch[0].length - 1);
    if (g1) return g1.inhalt.replace(/\\pm/g, "±").replace(/\s+/g, " ").trim();
  }
  return sauber.replace(/\\pm/g, "±");
}

/**
 * Parses `\newcommand{\Name}{...}` (and `\providecommand` / `\renewcommand`) definitions
 * from `generiert/werte.tex` for dynamic CodeMirror `\` autocompletion.
 */
export function leseWerteMakros(texInhalt: string): WerteMakro[] {
  const ergebnis: WerteMakro[] = [];
  const gesehen = new Set<string>();
  const muster = /\\(?:new|provide|renew)command\*?\s*\{\\([a-zA-Z]+)\}\s*\{/g;
  for (const zeile of texInhalt.split(/\r?\n/)) {
    const ohneKommentar = zeile.trimStart().startsWith("%") ? "" : zeile;
    if (!ohneKommentar) continue;
    muster.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = muster.exec(ohneKommentar)) !== null) {
      const name = m[1];
      const gruppeStart = m.index + m[0].length - 1;
      const gruppe = leseKlammerGruppe(ohneKommentar, gruppeStart);
      if (!gruppe || gesehen.has(name)) continue;
      gesehen.add(name);
      const rohWert = gruppe.inhalt.trim();
      ergebnis.push({
        name,
        befehl: `\\${name}`,
        rohWert,
        detail: formatiereMakroVorschau(rohWert),
      });
      muster.lastIndex = gruppe.ende;
    }
  }
  return ergebnis;
}

/** Validates that every excluded point has a non-negative integer index and non-empty rationale. */
export function pruefeExcludedPoints(punkte: readonly AusgeschlossenerPunkt[]): boolean {
  return punkte.every((p) => Number.isInteger(p.index) && p.index >= 0 && p.grund.trim().length > 0);
}

/** Builds a declarative `PlotSpec` from dialog state. */
export function bauePlotSpec(eingabe: {
  name: string;
  template: PlotTemplate;
  rohdatei: string;
  xSpalte: string;
  ySpalte?: string;
  dxSpalte?: string;
  dySpalte?: string;
  xEinheit: string;
  yEinheit: string;
  fit?: FitModell | "";
  titel?: string;
  excludedPoints?: AusgeschlossenerPunkt[];
  importOptionen?: ImportOptionen;
}): PlotSpec {
  const spalten: PlotSpec["spalten"] = { x: eingabe.xSpalte };
  if (eingabe.ySpalte) spalten.y = eingabe.ySpalte;
  if (eingabe.dxSpalte) spalten.dx = eingabe.dxSpalte;
  if (eingabe.dySpalte) spalten.dy = eingabe.dySpalte;

  const spec: PlotSpec = {
    version: 1,
    name: eingabe.name,
    template: eingabe.template,
    rohdatei: eingabe.rohdatei,
    spalten,
    x_einheit: eingabe.xEinheit.trim(),
    y_einheit: eingabe.yEinheit.trim(),
  };
  if (eingabe.fit) spec.fit = eingabe.fit;
  if (eingabe.titel?.trim()) spec.titel = eingabe.titel.trim();
  if (eingabe.excludedPoints && eingabe.excludedPoints.length > 0) {
    spec.excluded_points = eingabe.excludedPoints.map((p) => ({ index: p.index, grund: p.grund.trim() }));
  }
  if (
    eingabe.importOptionen &&
    (eingabe.importOptionen.trenner ||
      eingabe.importOptionen.dezimal ||
      eingabe.importOptionen.ueberspringe_zeilen !== undefined ||
      eingabe.importOptionen.blatt)
  ) {
    spec.import = eingabe.importOptionen;
  }
  return spec;
}

/** Builds a ready-to-insert LaTeX figure block referencing `plots/<name>.pdf` and optional `\Wert` macros. */
export function bauePlotFigureBlock(
  plotName: string,
  titel?: string,
  makros: readonly string[] = [],
  sprache: AppSprache = leseAppSprache(),
): string {
  const sauberName = plotName.replace(/^plots\//i, "").replace(/\.(plot\.json|pdf)$/i, "") || "plot";
  const standardTitel = titel?.trim() || uebersetze(sprache, `Auswertung ${sauberName}`, `Analysis ${sauberName}`);
  const makroSuffix = makros.length > 0 ? ` (${makros.join(", ")})` : "";
  return [
    "\\begin{figure}[htbp]",
    "  \\centering",
    `  \\includegraphics[width=0.85\\linewidth]{plots/${sauberName}.pdf}`,
    `  \\caption{${standardTitel}${makroSuffix}}`,
    `  \\label{fig:${sauberName}}`,
    "\\end{figure}",
    "",
  ].join("\n");
}
