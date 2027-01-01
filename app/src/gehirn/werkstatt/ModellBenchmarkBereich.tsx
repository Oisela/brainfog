import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { modellwahlApi, type FreiModell, type FreiWahl } from "../../tutor/frei/modellwahl.platz";
import { ModellAuswahl } from "../../tutor/ModellAuswahl";
import { hatTauriBackend } from "./kalibrierungStore";

export type BenchmarkKategorie =
  | "bestaetigung"
  | "lernfrage"
  | "herleitung"
  | "no_spoiler"
  | "whiteboard"
  | "ehrlichkeit";

export interface PaarZusammenfassung {
  paar_id: string;
  label: string;
  schnell_modell: string;
  denker_modell: string;
  zuege_gesamt: number;
  zuege_gemessen: number;
  ttft_avg_ms: number | null;
  ttft_p95_ms: number | null;
  gesamt_avg_ms: number;
  kosten_gesamt_usd: number;
  kosten_schnitt_usd: number;
  no_spoiler_quote: number;
  fach_quote: number;
  werkzeug_quote: number;
  qualitaet_score: number;
  empfohlen: boolean;
}

export interface BenchmarkBericht {
  gold_anzahl: number;
  kategorien: Partial<Record<BenchmarkKategorie, number>>;
  paare: PaarZusammenfassung[];
  quelle: "vault" | "leer" | string;
}

export interface BenchmarkLaufAnfrage {
  schnell_verbindung: string;
  schnell_modell: string;
  denker_verbindung: string;
  denker_modell: string;
  label?: string;
}

const KATEGORIE_TEXT: Record<BenchmarkKategorie, { de: string; en: string }> = {
  bestaetigung: { de: "Bestätigung (low)", en: "Confirmation (low)" },
  lernfrage: { de: "Lernfrage (medium)", en: "Study question (medium)" },
  herleitung: { de: "Herleitung (high)", en: "Derivation (high)" },
  no_spoiler: { de: "No-Spoiler", en: "No-Spoiler" },
  whiteboard: { de: "Whiteboard", en: "Whiteboard" },
  ehrlichkeit: { de: "Fehlendes Skript", en: "Missing notes" },
};

const LADE_VERZOEGERUNG_MS = 200;

const formatMs = (ms: number) => `${Math.round(ms)} ms`;
const formatSek = (ms: number, sprache: AppSprache) =>
  sprache === "en" ? `${(ms / 1000).toFixed(2)} s` : `${(ms / 1000).toFixed(2).replace(".", ",")} s`;
const formatUsd = (usd: number, sprache: AppSprache) =>
  sprache === "en" ? `$${usd.toFixed(4)}` : `${usd.toFixed(4).replace(".", ",")} $`;
const formatPct = (q: number) => `${Math.round(q * 100)} %`;
const formatScore = (s: number, sprache: AppSprache) =>
  sprache === "en" ? s.toFixed(1) : s.toFixed(1).replace(".", ",");
const modellKey = (m: FreiModell) => `${m.verbindung}\n${m.modell}`;

async function ladeStandardBenchmark(): Promise<BenchmarkBericht> {
  if (!hatTauriBackend()) {
    return { gold_anzahl: 0, kategorien: {}, paare: [], quelle: "leer" };
  }
  return invoke<BenchmarkBericht>("physik_benchmark_laden");
}

async function ladeStandardModelle(): Promise<FreiWahl | null> {
  if (!hatTauriBackend()) return null;
  try {
    return await modellwahlApi.lies();
  } catch {
    return null;
  }
}

async function starteStandardLauf(anfrage: BenchmarkLaufAnfrage): Promise<BenchmarkBericht> {
  return invoke<BenchmarkBericht>("physik_benchmark_laufen", { anfrage });
}

/**
 * Compact physics model-pair benchmark table inside Tutor-Werkstatt → System-Prüfstand.
 * Displays all 4 mandatory states (Laden > 200 ms, Leer, Fehler, Gefüllt) per DESIGN.md D12
 * and lets the user run the built-in gold set for a chosen fast + deep-thinker model pair.
 */
export function ModellBenchmarkBereich({
  ladeBenchmark = ladeStandardBenchmark,
  ladeModelle = ladeStandardModelle,
  starteLauf = starteStandardLauf,
}: {
  ladeBenchmark?: () => Promise<BenchmarkBericht>;
  ladeModelle?: () => Promise<FreiWahl | null>;
  starteLauf?: (anfrage: BenchmarkLaufAnfrage) => Promise<BenchmarkBericht>;
}) {
  const [sprache] = useAppSprache();
  const [bericht, setBericht] = useState<BenchmarkBericht | null>(null);
  const [modelle, setModelle] = useState<FreiModell[]>([]);
  const [schnellKey, setSchnellKey] = useState("");
  const [denkerKey, setDenkerKey] = useState("");
  const [laedt, setLaedt] = useState(true);
  const [laeuft, setLaeuft] = useState(false);
  const [zeigeLaden, setZeigeLaden] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laufFehler, setLaufFehler] = useState<string | null>(null);

  const lade = useCallback(async () => {
    setLaedt(true);
    setZeigeLaden(false);
    setFehler(null);
    const timer = window.setTimeout(() => setZeigeLaden(true), LADE_VERZOEGERUNG_MS);
    try {
      const daten = await ladeBenchmark();
      setBericht(daten);
    } catch (err) {
      setBericht(null);
      setFehler(err instanceof Error ? err.message : String(err));
    } finally {
      window.clearTimeout(timer);
      setZeigeLaden(false);
      setLaedt(false);
    }
  }, [ladeBenchmark]);

  useEffect(() => {
    void lade();
  }, [lade]);

  const aktualisiereModelle = useCallback(async () => {
    const wahl = await ladeModelle();
    if (!wahl?.modelle.length) {
      setModelle([]);
      return;
    }
    setModelle(wahl.modelle);
    const standardSchnell = wahl.gewaehlt ?? wahl.modelle[0];
    const standardDenker = wahl.vorbereiten ?? standardSchnell;
    const verfuegbar = new Set(wahl.modelle.map(modellKey));
    setSchnellKey((prev) => (verfuegbar.has(prev) ? prev : modellKey(standardSchnell)));
    setDenkerKey((prev) => (verfuegbar.has(prev) ? prev : modellKey(standardDenker)));
  }, [ladeModelle]);

  useEffect(() => {
    let aktiv = true;
    void ladeModelle().then((wahl) => {
      if (!aktiv || !wahl?.modelle.length) return;
      setModelle(wahl.modelle);
      const standardSchnell = wahl.gewaehlt ?? wahl.modelle[0];
      const standardDenker = wahl.vorbereiten ?? standardSchnell;
      setSchnellKey((prev) => prev || modellKey(standardSchnell));
      setDenkerKey((prev) => prev || modellKey(standardDenker));
    });
    return () => {
      aktiv = false;
    };
  }, [ladeModelle]);

  const schnell = modelle.find((m) => modellKey(m) === schnellKey) ?? null;
  const denker = modelle.find((m) => modellKey(m) === denkerKey) ?? null;

  const messlaufStarten = async () => {
    if (!schnell || !denker) return;
    setLaeuft(true);
    setLaufFehler(null);
    try {
      const label =
        modellKey(schnell) === modellKey(denker)
          ? schnell.name
          : `${schnell.name} + ${denker.name}`;
      const daten = await starteLauf({
        schnell_verbindung: schnell.verbindung,
        schnell_modell: schnell.modell,
        denker_verbindung: denker.verbindung,
        denker_modell: denker.modell,
        label,
      });
      setBericht(daten);
      setFehler(null);
    } catch (err) {
      setLaufFehler(err instanceof Error ? err.message : String(err));
    } finally {
      setLaeuft(false);
    }
  };

  const kategorieEintraege = Object.entries(bericht?.kategorien ?? {}) as [BenchmarkKategorie, number][];

  return (
    <section
      className="cw-karte"
      aria-label={uebersetze(sprache, "Modell-Paar-Benchmark (Physik-Gold-Set)", "Model Pair Benchmark (Physics Gold Set)")}
    >
      <div className="cw-kopf">
        <div>
          <div className="cw-tags">
            <span className="cw-pille cw-pille-info">{uebersetze(sprache, "Physik-Gold-Set", "Physics Gold Set")}</span>
            {bericht && bericht.gold_anzahl > 0 && (
              <span className="cw-pille cw-pille-neutral">
                {bericht.gold_anzahl} {uebersetze(sprache, "feste Züge", "fixed turns")}
              </span>
            )}
            {bericht && bericht.paare.some((p) => p.empfohlen) && (
              <span className="cw-pille cw-pille-ok">
                {uebersetze(sprache, "Empfohlen-Siegel vergeben", "Recommended badge awarded")}
              </span>
            )}
          </div>
          <h3>
            {uebersetze(
              sprache,
              "Modell-Paar-Benchmark (Tempo, Kosten, Qualität)",
              "Model Pair Benchmark (Speed, Cost, Quality)",
            )}
          </h3>
          <p className="cw-klein cw-muted">
            {uebersetze(
              sprache,
              "Spielt das feste Physik-Gold-Set über deine Verbindungen ab und wertet TTFT, Gesamtzeit, Kosten, No-Spoiler-Quote sowie Fach- und Werkzeug-Checks deterministisch aus.",
              "Runs the fixed Physics Gold Set via your connections and deterministically evaluates TTFT, total time, cost, no-spoiler rate, and subject/tool checks.",
            )}
          </p>
        </div>
        <div className="cw-aktionen">
          <button
            type="button"
            className="cw-knopf"
            onClick={() => {
              void lade();
              void aktualisiereModelle();
            }}
            disabled={laedt || laeuft}
          >
            {uebersetze(sprache, "Neu laden", "Reload")}
          </button>
        </div>
      </div>

      {kategorieEintraege.length > 0 && (
        <div className="cw-tags" aria-label={uebersetze(sprache, "Abdeckung Gold-Set", "Gold set coverage")}>
          {kategorieEintraege.map(([kat, n]) => (
            <span key={kat} className="cw-pille cw-pille-neutral">
              {KATEGORIE_TEXT[kat] ? uebersetze(sprache, KATEGORIE_TEXT[kat].de, KATEGORIE_TEXT[kat].en) : kat}: {n}
            </span>
          ))}
        </div>
      )}

      {modelle.length > 0 && (
        <div className="cw-assembler-form" aria-label={uebersetze(sprache, "Modell-Paar messen", "Benchmark model pair")}>
          <label className="cw-feld">
            <span className="cw-klein cw-muted">
              {uebersetze(sprache, "Schnelles Modell (low / medium)", "Fast model (low / medium)")}
            </span>
            <ModellAuswahl
              ariaLabel={uebersetze(sprache, "Schnelles Modell", "Fast model")}
              modelle={modelle}
              wert={schnellKey}
              disabled={laeuft}
              onWahl={(m) => m && setSchnellKey(modellKey(m))}
            />
          </label>
          <label className="cw-feld">
            <span className="cw-klein cw-muted">
              {uebersetze(sprache, "Denker-Modell (high)", "Thinker model (high)")}
            </span>
            <ModellAuswahl
              ariaLabel={uebersetze(sprache, "Denker-Modell", "Thinker model")}
              modelle={modelle}
              wert={denkerKey}
              disabled={laeuft}
              onWahl={(m) => m && setDenkerKey(modellKey(m))}
            />
          </label>
          <div className="cw-aktionen">
            <button
              type="button"
              className="cw-knopf"
              onClick={() => void messlaufStarten()}
              disabled={laeuft || laedt || !schnell || !denker}
            >
              {laeuft
                ? uebersetze(sprache, "Messlauf läuft …", "Running benchmark …")
                : uebersetze(sprache, "Messlauf starten", "Start benchmark")}
            </button>
          </div>
        </div>
      )}

      {laeuft && (
        <p className="cw-klein cw-muted" role="status" data-testid="benchmark-laufend">
          {sprache === "en"
            ? `Running benchmark (${bericht?.gold_anzahl || 18} gold turns) …`
            : `Messlauf läuft (${bericht?.gold_anzahl || 18} Gold-Züge) …`}
        </p>
      )}

      {laufFehler && (
        <div className="cw-leer-box" role="alert" data-testid="benchmark-lauf-fehler">
          <p className="cw-klein">
            {uebersetze(sprache, "Messlauf fehlgeschlagen", "Benchmark run failed")}: {laufFehler}
          </p>
        </div>
      )}

      {laedt && zeigeLaden && (
        <p className="cw-klein cw-muted" role="status" data-testid="benchmark-laden">
          {uebersetze(sprache, "Benchmark-Ergebnisse werden geladen …", "Loading benchmark results …")}
        </p>
      )}

      {!laedt && fehler && (
        <div className="cw-leer-box" role="alert" data-testid="benchmark-fehler">
          <p className="cw-klein">
            {uebersetze(sprache, "Benchmark konnte nicht geladen werden", "Could not load benchmark")}: {fehler}
          </p>
          <button type="button" className="cw-knopf" onClick={() => void lade()}>
            {uebersetze(sprache, "Erneut laden", "Retry")}
          </button>
        </div>
      )}

      {!laedt && !fehler && (!bericht || bericht.paare.length === 0) && (
        <div className="cw-leer-box" data-testid="benchmark-leer">
          <p className="cw-klein">
            {bericht && bericht.gold_anzahl > 0
              ? sprache === "en"
                ? `No benchmark runs saved yet for the ${bericht.gold_anzahl} Physics Gold turns.`
                : `Noch keine Messläufe für die ${bericht.gold_anzahl} Physik-Gold-Züge gespeichert.`
              : uebersetze(
                  sprache,
                  "Noch keine Messläufe vorhanden — in der Desktop-App wird der offene Vault ausgewertet.",
                  "No benchmark runs yet — in the desktop app the open vault is evaluated.",
                )}
          </p>
          <p className="cw-klein cw-muted">
            {sprache === "en" ? (
              <>
                Next step: Pick a model pair in the desktop app and start the benchmark (saves{" "}
                <code>cortex/modell-benchmark.json</code> atomically in the vault).
              </>
            ) : (
              <>
                Nächster Schritt: In der Desktop-App ein Modell-Paar wählen und den Messlauf starten (speichert{" "}
                <code>cortex/modell-benchmark.json</code> atomar im Vault).
              </>
            )}
          </p>
        </div>
      )}

      {!laedt && bericht && bericht.paare.length > 0 && (
        <div className="cw-tabelle-wrap" data-testid="benchmark-tabelle">
          <table className="cw-tabelle">
            <thead>
              <tr>
                <th>{uebersetze(sprache, "Modell-Paar", "Model pair")}</th>
                <th>{uebersetze(sprache, "Läufe", "Runs")}</th>
                <th>TTFT</th>
                <th>{uebersetze(sprache, "Gesamtzeit", "Total time")}</th>
                <th>{uebersetze(sprache, "Kosten", "Cost")}</th>
                <th>No-Spoiler</th>
                <th>{uebersetze(sprache, "Fach & Format", "Subject & Format")}</th>
                <th>{uebersetze(sprache, "Werkzeug", "Tools")}</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {bericht.paare.map((p) => (
                <tr key={p.paar_id} className={p.empfohlen ? "cw-bench-empfohlen" : undefined}>
                  <td>
                    <div className="cw-bench-paar">
                      <strong>{p.label}</strong>
                      {p.empfohlen && (
                        <span className="cw-pille cw-pille-ok">
                          {uebersetze(sprache, "✓ Empfohlen", "✓ Recommended")}
                        </span>
                      )}
                    </div>
                    <span className="cw-klein cw-muted">
                      {p.schnell_modell} + {p.denker_modell}
                    </span>
                  </td>
                  <td className="cw-bench-zahl">
                    {p.zuege_gemessen} / {p.zuege_gesamt}
                  </td>
                  <td className="cw-bench-zahl">
                    {p.ttft_avg_ms == null ? (
                      <span
                        className="cw-muted"
                        title={uebersetze(sprache, "Kein Streaming für dieses Modell-Paar", "No streaming for this model pair")}
                      >
                        —
                      </span>
                    ) : (
                      <>
                        <div>{formatMs(p.ttft_avg_ms)}</div>
                        {p.ttft_p95_ms != null && (
                          <span className="cw-klein cw-muted">p95 {formatMs(p.ttft_p95_ms)}</span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="cw-bench-zahl">{formatSek(p.gesamt_avg_ms, sprache)}</td>
                  <td className="cw-bench-zahl">
                    <div>{formatUsd(p.kosten_gesamt_usd, sprache)}</div>
                    <span className="cw-klein cw-muted">Ø {formatUsd(p.kosten_schnitt_usd, sprache)}</span>
                  </td>
                  <td className="cw-bench-zahl">{formatPct(p.no_spoiler_quote)}</td>
                  <td className="cw-bench-zahl">{formatPct(p.fach_quote)}</td>
                  <td className="cw-bench-zahl">{formatPct(p.werkzeug_quote)}</td>
                  <td className="cw-bench-zahl">
                    <strong>{formatScore(p.qualitaet_score, sprache)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
