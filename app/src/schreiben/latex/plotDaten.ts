import { leseAppSprache, uebersetze, type AppSprache } from "../../einstellungen/appSprache";
import type {
  AusgeschlossenerPunkt,
  DatenVorschau,
  FitModell,
  ImportOptionen,
  PlotProvenance,
  PlotSpec,
  PlotTemplate,
  ProblemZelle,
} from "./api";

const ROHDATEI_MUSTER = /^daten\/.+\.(csv|tsv|xlsx|txt)$/i;
const PLOT_SPEC_MUSTER = /^plots\/(.+)\.plot\.json$/i;
const DEFEKT_TEXT = /^(nan|ovl|inf|-inf|\+inf|err|#n\/a|#value!)$/i;
const VORSCHAU_MAX_ZEILEN = 8;

export type PlotSiegelStand = "ok" | "veraltet" | "fehler";

export interface PlotEintragStatus {
  specPfad: string;
  name: string;
  stand: PlotSiegelStand;
  provenance: PlotProvenance | null;
  fehlerText: string | null;
  spec?: PlotSpec | null;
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

/** Derives the non-canonical project folder from the opened `.tex` path (avoids `\\?\C:\...` on Windows). */
export function projektBasisOrdner(geoeffnetPfad: string, aktiveDatei: string, fallbackOrdner: string): string {
  const normPfad = geoeffnetPfad.replace(/\\/g, "/");
  const normAktiv = aktiveDatei.replace(/\\/g, "/").replace(/^\.\//, "");
  if (normAktiv && normPfad.endsWith(`/${normAktiv}`)) {
    return normPfad.slice(0, -normAktiv.length - 1);
  }
  return fallbackOrdner;
}

/** Joins a project-relative path onto a non-canonical project base folder safely. */
export function projektDateiPfad(basisOrdner: string, relPfad: string): string {
  const sauberBasis = basisOrdner.replace(/[\\/]+$/, "");
  const sauberRel = relPfad.replace(/^[\\/]+/, "");
  return `${sauberBasis}/${sauberRel}`;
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

/** Parses a raw `.plot.json` string into a `PlotSpec` if valid JSON with required fields. */
export function parsePlotSpec(raw: string | null): PlotSpec | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PlotSpec>;
    if (!parsed || typeof parsed.rohdatei !== "string" || typeof parsed.template !== "string" || !parsed.spalten) {
      return null;
    }
    return parsed as PlotSpec;
  } catch {
    return null;
  }
}

// Compact FIPS 180-4 SHA-256 fallback for environments without `crypto.subtle` (e.g. non-secure contexts).
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Pure(bytes: Uint8Array): string {
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const bitLen = bytes.length * 8;
  const padLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, "0")).join("");
}

/** Computes lowercase 64-character SHA-256 hex digest of UTF-8 `text`. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  if (typeof globalThis.crypto?.subtle?.digest === "function") {
    try {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    } catch {
      // Fall through to pure-TS implementation.
    }
  }
  return sha256Pure(bytes);
}

/** Compares current spec / raw data SHA-256 digests against a plot's provenance record. */
export async function istPlotVeraltet(
  provenance: PlotProvenance | null,
  specText: string | null,
  rohdateiText: string | null,
): Promise<boolean> {
  if (!provenance) return true;
  if (specText !== null) {
    const hash = await sha256Hex(specText);
    if (hash !== provenance.spec_sha256) return true;
  }
  if (rohdateiText !== null) {
    const hash = await sha256Hex(rohdateiText);
    if (hash !== provenance.rohdatei_sha256) return true;
  }
  return false;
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

/**
 * Maps 1-based raw file line numbers from `DatenVorschau.problem_zellen` to
 * exact 0-based `rIdx:cIdx` keys for `vorschau.zeilen`.
 */
export function problemZellenIndexSet(vorschau: DatenVorschau): Set<string> {
  const set = new Set<string>();
  const hatKopf = vorschau.spalten.length > 0 && !vorschau.spalten.every((s, i) => s === String(i));
  const ersteDatenZeile = vorschau.uebersprungene_zeilen + (hatKopf ? 2 : 1);
  for (const p of vorschau.problem_zellen) {
    const cIdx = vorschau.spalten.indexOf(p.spalte);
    const rIdx = p.zeile - ersteDatenZeile;
    if (cIdx >= 0 && rIdx >= 0 && rIdx < vorschau.zeilen.length) {
      set.add(`${rIdx}:${cIdx}`);
    }
  }
  return set;
}

function spalteZeile(zeile: string, trenner: string): string[] {
  const teile = trenner === " " ? zeile.trim().split(/\s+/) : zeile.split(trenner);
  return teile.map((z) => z.trim().replace(/^"(.*)"$/, "$1"));
}

function istGueltigeZahl(wert: string, dezimal: string): boolean {
  const sauber = wert.trim();
  if (!sauber || DEFEKT_TEXT.test(sauber)) return false;
  const norm = dezimal === "," ? sauber.replace(",", ".") : sauber;
  // Reject German decimal comma when dot mode is selected (and vice versa).
  if (dezimal === "." && sauber.includes(",")) return false;
  if (dezimal === "," && /^\d+\.\d+$/.test(sauber)) return false;
  const n = Number(norm);
  return Number.isFinite(n);
}

function extrahiereEinheit(kopf: string): string | null {
  const m = /(?:\[([^\]]+)\]|\(([^)]+)\))\s*$/.exec(kopf.trim());
  const e = (m?.[1] ?? m?.[2] ?? "").trim();
  return e || null;
}

/**
 * Deterministically re-parses an 8-row preview from raw delimited text when the user
 * adjusts `kopfzeilen`, `trenner`, or `dezimal` in `PlotDialog`.
 */
export function parseRohdatenVorschau(
  rohText: string,
  optionen: { kopfzeilen: number; trenner: string; dezimal: string },
  basis?: DatenVorschau | null,
): DatenVorschau {
  const ueberspringen = Math.max(0, Math.floor(optionen.kopfzeilen));
  const trenner = optionen.trenner || ";";
  const dezimal = optionen.dezimal === "," ? "," : ".";
  const alle = rohText.split(/\r?\n/);
  const rest = alle.slice(ueberspringen).filter((z) => z.trim().length > 0);
  if (rest.length === 0) {
    return {
      trenner,
      dezimalzeichen: dezimal,
      encoding: basis?.encoding ?? "UTF-8",
      uebersprungene_zeilen: ueberspringen,
      spalten: [],
      einheiten: [],
      blaetter: basis?.blaetter ?? [],
      gewaehltes_blatt: basis?.gewaehltes_blatt ?? null,
      zeilen: [],
      problem_zellen: [],
      statistik: [],
      gesamt_zeilen: 0,
    };
  }

  const erste = spalteZeile(rest[0], trenner);
  const ersteIstKopf = erste.some((z) => z.length > 0 && !istGueltigeZahl(z, dezimal));
  const spalten = ersteIstKopf ? erste.map((c, i) => c || String(i)) : erste.map((_, i) => String(i));
  const einheiten = ersteIstKopf ? spalten.map(extrahiereEinheit) : spalten.map(() => null);
  const datenZeilen = ersteIstKopf ? rest.slice(1) : rest;
  const ersteDatenZeileNr = ueberspringen + (ersteIstKopf ? 2 : 1);

  const zeilen: string[][] = [];
  const problemZellen: ProblemZelle[] = [];
  for (let i = 0; i < datenZeilen.length; i++) {
    const zellen = spalteZeile(datenZeilen[i], trenner);
    const padded = spalten.map((_, cIdx) => zellen[cIdx] ?? "");
    if (zeilen.length < VORSCHAU_MAX_ZEILEN) zeilen.push(padded);
    for (let cIdx = 0; cIdx < spalten.length; cIdx++) {
      const wert = padded[cIdx];
      if (!istGueltigeZahl(wert, dezimal)) {
        problemZellen.push({
          zeile: ersteDatenZeileNr + i,
          spalte: spalten[cIdx],
          wert,
          grund: wert.trim() ? "Keine Zahl" : "Leer",
        });
      }
    }
  }

  return {
    trenner,
    dezimalzeichen: dezimal,
    encoding: basis?.encoding ?? "UTF-8",
    uebersprungene_zeilen: ueberspringen,
    spalten,
    einheiten,
    blaetter: basis?.blaetter ?? [],
    gewaehltes_blatt: basis?.gewaehltes_blatt ?? null,
    zeilen,
    problem_zellen: problemZellen,
    statistik: basis?.statistik ?? [],
    gesamt_zeilen: datenZeilen.length,
  };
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
