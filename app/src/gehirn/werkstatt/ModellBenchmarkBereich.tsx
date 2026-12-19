import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { modellwahlApi, type FreiModell, type FreiWahl } from "../../tutor/frei/modellwahl.platz";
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

const KATEGORIE_TEXT: Record<BenchmarkKategorie, string> = {
  bestaetigung: "Bestätigung (low)",
  lernfrage: "Lernfrage (medium)",
  herleitung: "Herleitung (high)",
  no_spoiler: "No-Spoiler",
  whiteboard: "Whiteboard",
  ehrlichkeit: "Fehlendes Skript",
};

const LADE_VERZOEGERUNG_MS = 200;

const formatMs = (ms: number) => `${Math.round(ms)} ms`;
const formatSek = (ms: number) => `${(ms / 1000).toFixed(2).replace(".", ",")} s`;
const formatUsd = (usd: number) => `${usd.toFixed(4).replace(".", ",")} $`;
const formatPct = (q: number) => `${Math.round(q * 100)} %`;
const formatScore = (s: number) => s.toFixed(1).replace(".", ",");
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
    <section className="cw-karte" aria-label="Modell-Paar-Benchmark (Physik-Gold-Set)">
      <div className="cw-kopf">
        <div>
          <div className="cw-tags">
            <span className="cw-pille cw-pille-info">Physik-Gold-Set</span>
            {bericht && bericht.gold_anzahl > 0 && (
              <span className="cw-pille cw-pille-neutral">{bericht.gold_anzahl} feste Züge</span>
            )}
            {bericht && bericht.paare.some((p) => p.empfohlen) && (
              <span className="cw-pille cw-pille-ok">Empfohlen-Siegel vergeben</span>
            )}
          </div>
          <h3>Modell-Paar-Benchmark (Tempo, Kosten, Qualität)</h3>
          <p className="cw-klein cw-muted">
            Spielt das feste Physik-Gold-Set über deine Verbindungen ab und wertet TTFT, Gesamtzeit,
            Kosten, No-Spoiler-Quote sowie Fach- und Werkzeug-Checks deterministisch aus.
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
            Neu laden
          </button>
        </div>
      </div>

      {kategorieEintraege.length > 0 && (
        <div className="cw-tags" aria-label="Abdeckung Gold-Set">
          {kategorieEintraege.map(([kat, n]) => (
            <span key={kat} className="cw-pille cw-pille-neutral">
              {KATEGORIE_TEXT[kat] ?? kat}: {n}
            </span>
          ))}
        </div>
      )}

      {modelle.length > 0 && (
        <div className="cw-assembler-form" aria-label="Modell-Paar messen">
          <label className="cw-feld">
            <span className="cw-klein cw-muted">Schnelles Modell (low / medium)</span>
            <select
              aria-label="Schnelles Modell"
              value={schnellKey}
              onChange={(e) => setSchnellKey(e.target.value)}
              disabled={laeuft}
            >
              {modelle.map((m) => (
                <option key={modellKey(m)} value={modellKey(m)}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="cw-feld">
            <span className="cw-klein cw-muted">Denker-Modell (high)</span>
            <select
              aria-label="Denker-Modell"
              value={denkerKey}
              onChange={(e) => setDenkerKey(e.target.value)}
              disabled={laeuft}
            >
              {modelle.map((m) => (
                <option key={modellKey(m)} value={modellKey(m)}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <div className="cw-aktionen">
            <button
              type="button"
              className="cw-knopf"
              onClick={() => void messlaufStarten()}
              disabled={laeuft || laedt || !schnell || !denker}
            >
              {laeuft ? "Messlauf läuft …" : "Messlauf starten"}
            </button>
          </div>
        </div>
      )}

      {laeuft && (
        <p className="cw-klein cw-muted" role="status" data-testid="benchmark-laufend">
          Messlauf läuft ({bericht?.gold_anzahl || 18} Gold-Züge) …
        </p>
      )}

      {laufFehler && (
        <div className="cw-leer-box" role="alert" data-testid="benchmark-lauf-fehler">
          <p className="cw-klein">Messlauf fehlgeschlagen: {laufFehler}</p>
        </div>
      )}

      {laedt && zeigeLaden && (
        <p className="cw-klein cw-muted" role="status" data-testid="benchmark-laden">
          Benchmark-Ergebnisse werden geladen …
        </p>
      )}

      {!laedt && fehler && (
        <div className="cw-leer-box" role="alert" data-testid="benchmark-fehler">
          <p className="cw-klein">Benchmark konnte nicht geladen werden: {fehler}</p>
          <button type="button" className="cw-knopf" onClick={() => void lade()}>
            Erneut laden
          </button>
        </div>
      )}

      {!laedt && !fehler && (!bericht || bericht.paare.length === 0) && (
        <div className="cw-leer-box" data-testid="benchmark-leer">
          <p className="cw-klein">
            {bericht && bericht.gold_anzahl > 0
              ? `Noch keine Messläufe für die ${bericht.gold_anzahl} Physik-Gold-Züge gespeichert.`
              : "Noch keine Messläufe vorhanden — in der Desktop-App wird der offene Vault ausgewertet."}
          </p>
          <p className="cw-klein cw-muted">
            Nächster Schritt: In der Desktop-App ein Modell-Paar wählen und den Messlauf starten
            (speichert <code>cortex/modell-benchmark.json</code> atomar im Vault).
          </p>
        </div>
      )}

      {!laedt && bericht && bericht.paare.length > 0 && (
        <div className="cw-tabelle-wrap" data-testid="benchmark-tabelle">
          <table className="cw-tabelle">
            <thead>
              <tr>
                <th>Modell-Paar</th>
                <th>Läufe</th>
                <th>TTFT</th>
                <th>Gesamtzeit</th>
                <th>Kosten</th>
                <th>No-Spoiler</th>
                <th>Fach &amp; Format</th>
                <th>Werkzeug</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {bericht.paare.map((p) => (
                <tr key={p.paar_id} className={p.empfohlen ? "cw-bench-empfohlen" : undefined}>
                  <td>
                    <div className="cw-bench-paar">
                      <strong>{p.label}</strong>
                      {p.empfohlen && <span className="cw-pille cw-pille-ok">✓ Empfohlen</span>}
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
                      <span className="cw-muted" title="Kein Streaming für dieses Modell-Paar">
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
                  <td className="cw-bench-zahl">{formatSek(p.gesamt_avg_ms)}</td>
                  <td className="cw-bench-zahl">
                    <div>{formatUsd(p.kosten_gesamt_usd)}</div>
                    <span className="cw-klein cw-muted">Ø {formatUsd(p.kosten_schnitt_usd)}</span>
                  </td>
                  <td className="cw-bench-zahl">{formatPct(p.no_spoiler_quote)}</td>
                  <td className="cw-bench-zahl">{formatPct(p.fach_quote)}</td>
                  <td className="cw-bench-zahl">{formatPct(p.werkzeug_quote)}</td>
                  <td className="cw-bench-zahl">
                    <strong>{formatScore(p.qualitaet_score)}</strong>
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
