import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Dialog } from "../../design/Dialog";
import { pl, uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import type {
  AusgeschlossenerPunkt,
  DatenVorschau,
  FitModell,
  LatexApi,
  PlotAusfuehrungErgebnis,
  PlotProvenance,
  PlotSpec,
  PlotTemplate,
} from "./api";
import {
  bauePlotFigureBlock,
  bauePlotSpec,
  plotNameAusSpec,
  pruefeExcludedPoints,
  pruefsiegelKurztext,
  siegelLabel,
  standardSpecPfad,
} from "./plotDaten";

const TEMPLATES: readonly { id: PlotTemplate; de: string; en: string }[] = [
  { id: "xy_fit", de: "XY-Plot & Fit", en: "XY plot & fit" },
  { id: "histogramm", de: "Histogramm", en: "Histogram" },
  { id: "spektrum_peaks", de: "Spektrum & Peaks", en: "Spectrum & peaks" },
  { id: "mehrfach_vergleich", de: "Mehrfachvergleich", en: "Multi-series comparison" },
  { id: "log_bode", de: "Log / Bode", en: "Log / Bode" },
];

const FIT_MODELLE: readonly { id: FitModell | ""; de: string; en: string }[] = [
  { id: "", de: "Kein Fit", en: "No fit" },
  { id: "linear", de: "Linear (a·x + b)", en: "Linear (a·x + b)" },
  { id: "quadratisch", de: "Quadratisch (a·x² + b·x + c)", en: "Quadratic (a·x² + b·x + c)" },
  { id: "exponentiell", de: "Exponentiell (a·exp(b·x))", en: "Exponential (a·exp(b·x))" },
  { id: "potenz", de: "Potenzgesetz (a·x^b)", en: "Power law (a·x^b)" },
  { id: "gauss", de: "Gauß-Glocke", en: "Gaussian" },
  { id: "lorentz", de: "Lorentz-Profil", en: "Lorentzian" },
];

const DEFEKT_WERT = /^(nan|ovl|inf|-inf|err|#n\/a|#value!)$/i;

export interface PlotDialogProps {
  projektOrdner: string;
  rohdatei: string;
  specPfad?: string;
  initialProvenance?: PlotProvenance | null;
  latex: LatexApi;
  onErgebnis?: (specPfad: string, ergebnis: PlotAusfuehrungErgebnis, spec: PlotSpec) => void;
  onEinfuegen: (latexBlock: string) => void;
  onSchliessen: () => void;
}

function trennerLabel(t: string, sprache: AppSprache): string {
  if (t === "\t") return "Tab (\\t)";
  if (t === " ") return uebersetze(sprache, "Leerzeichen", "Space");
  return t;
}

/** Compact physics plot & lab-data import dialog (FT3567). */
export function PlotDialog({
  projektOrdner,
  rohdatei,
  specPfad: initialSpecPfad,
  initialProvenance = null,
  latex,
  onErgebnis,
  onEinfuegen,
  onSchliessen,
}: PlotDialogProps) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const specPfad = initialSpecPfad ?? standardSpecPfad(rohdatei);
  const plotName = plotNameAusSpec(specPfad);

  const [vorschau, setVorschau] = useState<DatenVorschau | null>(null);
  const [laedtVorschau, setLaedtVorschau] = useState(true);
  const [vorschauFehler, setVorschauFehler] = useState<string | null>(null);

  // 3 simple import correction controls (+ optional .xlsx sheet)
  const [kopfzeilen, setKopfzeilen] = useState(0);
  const [trenner, setTrenner] = useState(";");
  const [dezimal, setDezimal] = useState(".");
  const [blatt, setBlatt] = useState<string | null>(null);

  // Plot configuration
  const [template, setTemplate] = useState<PlotTemplate>("xy_fit");
  const [xSpalte, setXSpalte] = useState("");
  const [ySpalte, setYSpalte] = useState("");
  const [dxSpalte, setDxSpalte] = useState("");
  const [dySpalte, setDySpalte] = useState("");
  const [xEinheit, setXEinheit] = useState("");
  const [yEinheit, setYEinheit] = useState("");
  const [fit, setFit] = useState<FitModell | "">("linear");
  const [titel, setTitel] = useState("");
  const [excluded, setExcluded] = useState<AusgeschlossenerPunkt[]>([]);

  // Execution & verification seal state
  const [rechnet, setRechnet] = useState(false);
  const [rechenFehler, setRechenFehler] = useState<string | null>(null);
  const [provenance, setProvenance] = useState<PlotProvenance | null>(initialProvenance);

  useEffect(() => {
    let aktiv = true;
    setLaedtVorschau(true);
    setVorschauFehler(null);
    const abruf = latex.datenVorschau?.(projektOrdner, rohdatei, blatt);
    if (!abruf) {
      setLaedtVorschau(false);
      setVorschauFehler(tr("Datenvorschau ist nicht verfügbar.", "Data preview is unavailable."));
      return;
    }
    abruf.then(
      (v) => {
        if (!aktiv) return;
        setVorschau(v);
        setKopfzeilen(v.uebersprungene_zeilen);
        setTrenner(v.trenner || ";");
        setDezimal(v.dezimalzeichen || ".");
        if (v.gewaehltes_blatt && blatt === null) setBlatt(v.gewaehltes_blatt);
        if (v.spalten.length > 0) {
          setXSpalte((alt) => (alt && v.spalten.includes(alt) ? alt : v.spalten[0]));
          const yIdx = v.spalten.length > 1 ? 1 : 0;
          setYSpalte((alt) => (alt && v.spalten.includes(alt) ? alt : v.spalten[yIdx] ?? ""));
          setXEinheit((alt) => alt || v.einheiten[0] || "");
          setYEinheit((alt) => alt || v.einheiten[yIdx] || "");
        }
        setLaedtVorschau(false);
      },
      (err) => {
        if (!aktiv) return;
        setVorschauFehler(String(err));
        setLaedtVorschau(false);
      },
    );
    return () => {
      aktiv = false;
    };
  }, [projektOrdner, rohdatei, blatt]);

  const problemSet = useMemo(() => {
    const map = new Set<string>();
    if (!vorschau) return map;
    for (const p of vorschau.problem_zellen) {
      const colIdx = vorschau.spalten.indexOf(p.spalte);
      if (colIdx >= 0) {
        map.add(`${p.zeile}:${colIdx}`);
        // Also match 0-based row indices from preview rows
        map.add(`${p.zeile - 1}:${colIdx}`);
      }
    }
    return map;
  }, [vorschau]);

  const excludedGueltig = pruefeExcludedPoints(excluded);
  const kannRechnen =
    !rechnet &&
    !laedtVorschau &&
    Boolean(xSpalte) &&
    (template === "histogramm" || Boolean(ySpalte)) &&
    excludedGueltig;

  const zeilen = vorschau ? vorschau.zeilen.slice(0, 8) : [];
  const spalten = vorschau?.spalten ?? [];

  async function ausfuehren(e: FormEvent) {
    e.preventDefault();
    if (!kannRechnen) return;
    if (!latex.plotAusfuehren) {
      setRechenFehler(tr("Plot-Rechenkern ist nicht verfügbar.", "Plot compute core is unavailable."));
      return;
    }
    setRechnet(true);
    setRechenFehler(null);
    const spec = bauePlotSpec({
      name: plotName,
      template,
      rohdatei,
      xSpalte,
      ySpalte: template === "histogramm" ? undefined : ySpalte,
      dxSpalte: dxSpalte || undefined,
      dySpalte: dySpalte || undefined,
      xEinheit,
      yEinheit,
      fit: template === "histogramm" ? "" : fit,
      titel,
      excludedPoints: excluded,
      importOptionen: {
        trenner,
        dezimal,
        ueberspringe_zeilen: kopfzeilen,
        blatt: blatt ?? undefined,
      },
    });
    try {
      const erg = await latex.plotAusfuehren(projektOrdner, specPfad);
      setProvenance(erg.provenance);
      if (!erg.ok || erg.provenance.pruefsiegel === "fehler") {
        setRechenFehler(
          erg.provenance.fehler[0] ||
            erg.stderr.trim() ||
            tr("Plot konnte nicht berechnet werden.", "Plot computation failed."),
        );
      }
      onErgebnis?.(specPfad, erg, spec);
    } catch (err) {
      setRechenFehler(String(err));
    } finally {
      setRechnet(false);
    }
  }

  function einfuegen() {
    const makros = (provenance?.unsicherheiten ?? []).map((u) => (u.makro.startsWith("\\") ? u.makro : `\\${u.makro}`));
    const block = bauePlotFigureBlock(plotName, titel, makros, sprache);
    onEinfuegen(block);
    onSchliessen();
  }

  const siegelOk = provenance !== null && provenance.pruefsiegel === "ok" && !rechenFehler;

  return (
    <Dialog aria-labelledby="latex-plot-titel" onSchliessen={onSchliessen} portal className="latex-plot-dialog">
      <form className="latex-plot-form" onSubmit={(e) => void ausfuehren(e)}>
        <header className="latex-plot-kopf">
          <h2 id="latex-plot-titel">{tr("Messdaten & Plot", "Measurement data & plot")}</h2>
          <span className="klein gedaempft latex-plot-datei">{rohdatei}</span>
        </header>

        <section className="latex-plot-abschnitt" aria-label={tr("Import-Einstellungen", "Import settings")}>
          <div className="latex-plot-regler">
            <div className="latex-plot-regler-gruppe">
              <span className="klein gedaempft">{tr("Kopfzeilen", "Header lines")}</span>
              <button
                type="button"
                aria-label={tr("Kopfzeilen verringern", "Decrease header lines")}
                onClick={() => setKopfzeilen((n) => Math.max(0, n - 1))}
                disabled={kopfzeilen <= 0}
              >
                −
              </button>
              <span className="latex-plot-zahl" data-testid="plot-kopfzeilen">
                {kopfzeilen}
              </span>
              <button
                type="button"
                aria-label={tr("Kopfzeilen erhöhen", "Increase header lines")}
                onClick={() => setKopfzeilen((n) => n + 1)}
              >
                +
              </button>
            </div>
            <label className="latex-plot-feld-inline">
              <span>{tr("Trenner", "Delimiter")}</span>
              <select aria-label={tr("Trenner", "Delimiter")} value={trenner} onChange={(e) => setTrenner(e.target.value)}>
                {[";", ",", "\t", " "].map((t) => (
                  <option key={t} value={t}>
                    {trennerLabel(t, sprache)}
                  </option>
                ))}
              </select>
            </label>
            <label className="latex-plot-feld-inline">
              <span>{tr("Dezimal", "Decimal")}</span>
              <select
                aria-label={tr("Komma/Punkt", "Comma/Point")}
                value={dezimal}
                onChange={(e) => setDezimal(e.target.value)}
              >
                <option value=".">{tr("Punkt (.)", "Point (.)")}</option>
                <option value=",">{tr("Komma (,)", "Comma (,)")}</option>
              </select>
            </label>
            {vorschau && vorschau.blaetter.length > 0 && (
              <label className="latex-plot-feld-inline">
                <span>{tr("Blatt", "Sheet")}</span>
                <select
                  aria-label={tr("Excel-Blatt", "Excel sheet")}
                  value={blatt ?? vorschau.gewaehltes_blatt ?? vorschau.blaetter[0]}
                  onChange={(e) => setBlatt(e.target.value)}
                >
                  {vorschau.blaetter.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {laedtVorschau && <p className="klein gedaempft">{tr("Lade Datenvorschau …", "Loading data preview …")}</p>}
          {vorschauFehler && (
            <p className="fehler klein" role="alert">
              {vorschauFehler}
            </p>
          )}
          {vorschau && !laedtVorschau && (
            <>
              <p className="klein gedaempft" data-testid="plot-meta-hinweis">
                {`${vorschau.uebersprungene_zeilen} ${pl(
                  sprache,
                  vorschau.uebersprungene_zeilen,
                  "Kopfzeile übersprungen",
                  "Kopfzeilen übersprungen",
                  "header line skipped",
                  "header lines skipped",
                )} · ${vorschau.gesamt_zeilen} ${pl(sprache, vorschau.gesamt_zeilen, "Zeile", "Zeilen", "row", "rows")} · ${vorschau.encoding}`}
                {vorschau.problem_zellen.length > 0 &&
                  ` · ${vorschau.problem_zellen.length} ${pl(
                    sprache,
                    vorschau.problem_zellen.length,
                    "defekte Zelle",
                    "defekte Zellen",
                    "defective cell",
                    "defective cells",
                  )}`}
              </p>
              <div className="latex-plot-tabelle-huelle">
                <table className="latex-plot-tabelle" aria-label={tr("Datenvorschau (8 Zeilen)", "Data preview (8 rows)")}>
                  <thead>
                    <tr>
                      <th>#</th>
                      {spalten.map((sp, i) => (
                        <th key={`${sp}-${i}`}>
                          {sp}
                          {vorschau.einheiten[i] ? ` [${vorschau.einheiten[i]}]` : ""}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {zeilen.map((z, rIdx) => (
                      <tr key={rIdx}>
                        <td className="gedaempft">{rIdx}</td>
                        {spalten.map((_, cIdx) => {
                          const wert = z[cIdx] ?? "";
                          const defekt =
                            problemSet.has(`${rIdx}:${cIdx}`) ||
                            DEFEKT_WERT.test(wert.trim()) ||
                            wert.trim() === "";
                          return (
                            <td
                              key={cIdx}
                              className={defekt ? "latex-plot-zelle-defekt" : undefined}
                              data-defekt={defekt ? "true" : undefined}
                            >
                              {wert || "—"}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        <section className="latex-plot-abschnitt" aria-label={tr("Plot-Konfiguration", "Plot configuration")}>
          <div className="latex-plot-raster">
            <label>
              <span>{tr("Vorlage", "Template")}</span>
              <select
                aria-label={tr("Vorlage", "Template")}
                value={template}
                onChange={(e) => setTemplate(e.target.value as PlotTemplate)}
              >
                {TEMPLATES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {tr(t.de, t.en)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{tr("Fit-Modell", "Fit model")}</span>
              <select
                aria-label={tr("Fit-Modell", "Fit model")}
                value={fit}
                disabled={template === "histogramm"}
                onChange={(e) => setFit(e.target.value as FitModell | "")}
              >
                {FIT_MODELLE.map((f) => (
                  <option key={f.id || "none"} value={f.id}>
                    {tr(f.de, f.en)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{tr("X-Spalte", "X column")}</span>
              <select
                aria-label={tr("X-Spalte", "X column")}
                value={xSpalte}
                onChange={(e) => {
                  setXSpalte(e.target.value);
                  const idx = spalten.indexOf(e.target.value);
                  if (idx >= 0 && vorschau?.einheiten[idx]) setXEinheit(vorschau.einheiten[idx] ?? "");
                }}
              >
                {spalten.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{tr("Y-Spalte", "Y column")}</span>
              <select
                aria-label={tr("Y-Spalte", "Y column")}
                value={ySpalte}
                disabled={template === "histogramm"}
                onChange={(e) => {
                  setYSpalte(e.target.value);
                  const idx = spalten.indexOf(e.target.value);
                  if (idx >= 0 && vorschau?.einheiten[idx]) setYEinheit(vorschau.einheiten[idx] ?? "");
                }}
              >
                <option value="">{tr("— wählen —", "— select —")}</option>
                {spalten.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{tr("dX-Spalte (optional)", "dX column (optional)")}</span>
              <select aria-label={tr("dX-Spalte", "dX column")} value={dxSpalte} onChange={(e) => setDxSpalte(e.target.value)}>
                <option value="">{tr("Keine", "None")}</option>
                {spalten.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{tr("dY-Spalte (optional)", "dY column (optional)")}</span>
              <select aria-label={tr("dY-Spalte", "dY column")} value={dySpalte} onChange={(e) => setDySpalte(e.target.value)}>
                <option value="">{tr("Keine", "None")}</option>
                {spalten.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{tr("X-Einheit", "X unit")}</span>
              <input
                type="text"
                value={xEinheit}
                onChange={(e) => setXEinheit(e.target.value)}
                placeholder="m, s, V …"
              />
            </label>
            <label>
              <span>{tr("Y-Einheit", "Y unit")}</span>
              <input
                type="text"
                value={yEinheit}
                onChange={(e) => setYEinheit(e.target.value)}
                placeholder="s^2, A, Hz …"
              />
            </label>
            <label className="latex-plot-titel-feld">
              <span>{tr("Bildunterschrift (optional)", "Caption (optional)")}</span>
              <input
                type="text"
                value={titel}
                onChange={(e) => setTitel(e.target.value)}
                placeholder={tr("z. B. Schwingungsdauer über Fadenlänge", "e.g. Period vs. pendulum length")}
              />
            </label>
          </div>

          <div className="latex-plot-ausschluss">
            <div className="latex-plot-ausschluss-kopf">
              <span className="klein gedaempft">
                {tr("Ausgeschlossene Punkte (Pflichtbegründung)", "Excluded points (mandatory rationale)")}
              </span>
              <button
                type="button"
                onClick={() => setExcluded((alt) => [...alt, { index: 0, grund: "" }])}
              >
                {tr("+ Punkt ausschließen", "+ Exclude point")}
              </button>
            </div>
            {excluded.map((p, idx) => (
              <div key={idx} className="latex-plot-ausschluss-zeile">
                <input
                  type="number"
                  min={0}
                  step={1}
                  aria-label={tr(`Punkt-Index ${idx + 1}`, `Point index ${idx + 1}`)}
                  value={p.index}
                  onChange={(e) => {
                    const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
                    setExcluded((alt) => alt.map((x, i) => (i === idx ? { ...x, index: n } : x)));
                  }}
                />
                <input
                  type="text"
                  aria-label={tr(`Begründung ${idx + 1}`, `Rationale ${idx + 1}`)}
                  placeholder={tr("Pflichtbegründung (z. B. Messgerät übersteuert)", "Mandatory rationale (e.g. sensor overload)")}
                  value={p.grund}
                  onChange={(e) =>
                    setExcluded((alt) => alt.map((x, i) => (i === idx ? { ...x, grund: e.target.value } : x)))
                  }
                />
                <button
                  type="button"
                  aria-label={tr("Ausschluss entfernen", "Remove exclusion")}
                  onClick={() => setExcluded((alt) => alt.filter((_, i) => i !== idx))}
                >
                  ×
                </button>
              </div>
            ))}
            {!excludedGueltig && (
              <p className="fehler klein" role="alert">
                {tr(
                  "Jeder ausgeschlossene Messpunkt braucht eine Begründung.",
                  "Every excluded data point requires a rationale.",
                )}
              </p>
            )}
          </div>
        </section>

        {(provenance || rechenFehler) && (
          <div
            className="latex-plot-siegel-box"
            data-testid="plot-dialog-siegel"
            data-siegel={rechenFehler || provenance?.pruefsiegel === "fehler" ? "fehler" : "ok"}
            role="status"
          >
            <strong>
              {siegelLabel(rechenFehler || provenance?.pruefsiegel === "fehler" ? "fehler" : "ok", sprache)}
            </strong>
            {provenance && <span className="klein">{pruefsiegelKurztext(provenance, sprache)}</span>}
            {rechenFehler && <p className="fehler klein">{rechenFehler}</p>}
          </div>
        )}

        <footer className="latex-neu-knoepfe">
          <button type="button" onClick={onSchliessen}>
            {tr("Abbrechen", "Cancel")}
          </button>
          <button type="button" onClick={einfuegen} disabled={!siegelOk && !initialProvenance}>
            {tr("Plot + \\Wert einfügen", "Insert plot + \\Value")}
          </button>
          <button type="submit" className="primaer" disabled={!kannRechnen}>
            {rechnet ? tr("Rechnet …", "Computing …") : tr("Rechnen & Plot bauen", "Compute & build plot")}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
