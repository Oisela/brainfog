import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { ModellBenchmarkBereich } from "./ModellBenchmarkBereich";

export interface PruefstandCheckErgebnis {
  id: string;
  titel: string;
  bereich: string;
  kurzbeschreibung: string;
  bestanden: boolean;
  laufzeit_ms: number;
  zusammenfassung: string;
  befunde: string[];
  nachweis: Record<string, unknown>;
}

export interface PruefstandBericht {
  gesamt_bestanden: boolean;
  bestanden_anzahl: number;
  gesamt_anzahl: number;
  gesamt_laufzeit_ms: number;
  checks: PruefstandCheckErgebnis[];
}

interface CheckMetadaten {
  id: string;
  titel: string;
  bereich: string;
  kurzbeschreibung: string;
}

interface CheckEintrag {
  ergebnis: PruefstandCheckErgebnis;
  durchlaeufe: number;
}

const CHECK_METADATEN: readonly CheckMetadaten[] = [
  {
    id: "lektion-gold-pruefstand",
    titel: "1. Lektion-Prüfstand (Gold-Szenarien & Matrix-Raster)",
    bereich: "Lektion-Prüfstand",
    kurzbeschreibung:
      "Spielt alle eingebauten Gold-Lektionen deterministisch gegen bewerte_pruefstand und prüft Objektiv-Kriterien sowie Matrix-Raster.",
  },
  {
    id: "harte-szenarien-did03",
    titel: "2. Vier harte Szenarien (Zwischenfrage, Rechenfehler, Blockade, No-Spoiler)",
    bereich: "DID-03",
    kurzbeschreibung:
      "Prüft Referenz-Erfolg, Gegenbeispiel-Erkennung und Schrittprüfung für alle 4 harten Szenario-Familien.",
  },
  {
    id: "tutor-eval-golden-suite",
    titel: "3. Tutor-Eval Golden-Suite (Train & Holdout)",
    bereich: "Eval-Suite",
    kurzbeschreibung:
      "Führt tutor_eval::eval_suite über alle Golden-Fälle (Spoiler, Werkzeug, Rolle, Rechnung, Didaktik) getrennt nach Train/Holdout aus.",
  },
  {
    id: "didaktik-policy-guardrails",
    titel: "4. Didaktik-Policy & Guardrails (Formel-Gate, Spoiler, Blockade)",
    bereich: "Didaktik-Policy",
    kurzbeschreibung:
      "Prüft Formel-Gate, No-Spoiler-Guardrail, Anti-Sykophantie und Blockade-Erkennung direkt gegen didaktik_policy.",
  },
  {
    id: "assembler-token-g1-router",
    titel: "5. Assembler-Token-Budget, G1-Schutz & Code-Router",
    bereich: "Assembler & G1",
    kurzbeschreibung:
      "Prüft system_text_schichten_mit_bericht (Token-Buchhaltung & G1-Konflikt-Block) sowie deterministisches Top-3-Routing.",
  },
];

function fehlerText(err: unknown): string {
  if (typeof err === "string" && err.trim().length > 0) return err;
  if (err instanceof Error && err.message.trim().length > 0) return err.message;
  return "Prüfstand-Aufruf fehlgeschlagen.";
}

export function PruefstandTab() {
  const [ergebnisse, setErgebnisse] = useState<Record<string, CheckEintrag>>({});
  const [gesamtLaeufe, setGesamtLaeufe] = useState(0);
  const [laufend, setLaufend] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  const ausgefuehrt = Object.values(ergebnisse);
  const bestandeneAnzahl = ausgefuehrt.filter((e) => e.ergebnis.bestanden).length;
  const fehlgeschlageneAnzahl = ausgefuehrt.filter((e) => !e.ergebnis.bestanden).length;
  const gesamtMs = ausgefuehrt.reduce((sum, e) => sum + e.ergebnis.laufzeit_ms, 0);

  const pruefstandLaufen = async (checkId?: string) => {
    setLaufend(checkId ?? "__alle__");
    setFehler(null);
    try {
      const bericht = await invoke<PruefstandBericht>(
        "didaktik_pruefstand_laufen",
        checkId ? { checkId } : {},
      );
      setErgebnisse((prev) => {
        const naechste: Record<string, CheckEintrag> = { ...prev };
        for (const check of bericht.checks) {
          naechste[check.id] = {
            ergebnis: check,
            durchlaeufe: (prev[check.id]?.durchlaeufe ?? 0) + 1,
          };
        }
        return naechste;
      });
      if (!checkId) {
        setGesamtLaeufe((n) => n + 1);
      }
    } catch (err) {
      setFehler(fehlerText(err));
    } finally {
      setLaufend(null);
    }
  };

  const zuruecksetzen = () => {
    setErgebnisse({});
    setGesamtLaeufe(0);
    setFehler(null);
  };

  const statusPilleKlasse =
    fehlgeschlageneAnzahl > 0
      ? "cw-pille-warn"
      : bestandeneAnzahl === CHECK_METADATEN.length
        ? "cw-pille-ok"
        : "cw-pille-neutral";

  return (
    <div className="cw-stapel">
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <div className="cw-tags">
              <span className="cw-pille cw-pille-info">
                Rust-Kern · Offline-Vertragsprüfungen
              </span>
              <span className={`cw-pille ${statusPilleKlasse}`}>
                {bestandeneAnzahl} / {CHECK_METADATEN.length} bestanden
              </span>
              {fehlgeschlageneAnzahl > 0 && (
                <span className="cw-pille cw-pille-warn">
                  {fehlgeschlageneAnzahl} fehlgeschlagen
                </span>
              )}
              {ausgefuehrt.length > 0 && (
                <span className="cw-pille cw-pille-info">
                  Gesamtlaufzeit: {gesamtMs} ms{gesamtLaeufe > 0 ? ` · Lauf #${gesamtLaeufe}` : ""}
                </span>
              )}
            </div>
            <h3>System-Prüfstand (Cortex End-to-End)</h3>
            <p className="cw-klein cw-muted">
              Echte 1-Klick-Prüfkette gegen den Rust-Kern (`lern-core`): Gold-Lektionen, die 4 harten
              DID-03-Szenarien, Tutor-Eval-Suite, Didaktik-Policy-Guardrails sowie Assembler-G1-Schutz
              und Code-Router — ohne Netz und ohne Mocks.
            </p>
          </div>
          <div className="cw-aktionen">
            <button
              type="button"
              className="cw-knopf cw-knopf-primaer"
              disabled={laufend !== null}
              onClick={() => void pruefstandLaufen()}
            >
              {laufend === "__alle__" ? "Prüfstand läuft …" : "Alle 5 Checks ausführen"}
            </button>
            {ausgefuehrt.length > 0 && (
              <button
                type="button"
                className="cw-knopf"
                disabled={laufend !== null}
                onClick={zuruecksetzen}
              >
                Zurücksetzen
              </button>
            )}
          </div>
        </div>

        {fehler && (
          <div className="cw-leer-box" role="alert" data-testid="pruefstand-fehler">
            <strong>Prüfstand-Fehler:</strong> {fehler}
          </div>
        )}
      </section>

      <section className="cw-stapel-eng" aria-label="Prüfstand-Checks">
        {CHECK_METADATEN.map((meta) => {
          const eintrag = ergebnisse[meta.id];
          const erg = eintrag?.ergebnis ?? null;
          const istLaufend = laufend === "__alle__" || laufend === meta.id;
          const titel = erg?.titel ?? meta.titel;
          const bereich = erg?.bereich ?? meta.bereich;
          const kurzbeschreibung = erg?.kurzbeschreibung ?? meta.kurzbeschreibung;

          let pilleKlasse = "cw-pille-neutral";
          let pilleText = "○ Bereit";
          if (istLaufend) {
            pilleKlasse = "cw-pille-info";
            pilleText = "Läuft …";
          } else if (erg) {
            pilleKlasse = erg.bestanden ? "cw-pille-ok" : "cw-pille-warn";
            pilleText = erg.bestanden ? "✓ Bestanden" : "✗ Fehlgeschlagen";
          }

          return (
            <article key={meta.id} className="cw-subkarte" data-testid={`pruefstand-check-${meta.id}`}>
              <div className="cw-zeile-abstand">
                <div className="cw-tags">
                  <span className={`cw-pille ${pilleKlasse}`}>{pilleText}</span>
                  <span className="cw-pille cw-pille-info">{bereich}</span>
                  <span className="cw-pille cw-pille-neutral">
                    {erg ? `${erg.laufzeit_ms} ms` : "— ms"}
                  </span>
                  {eintrag && eintrag.durchlaeufe > 1 && (
                    <span className="cw-pille cw-pille-neutral">
                      {eintrag.durchlaeufe}× geprüft
                    </span>
                  )}
                </div>
                <div className="cw-aktionen">
                  <button
                    type="button"
                    className="cw-mini-knopf"
                    disabled={laufend !== null}
                    onClick={() => void pruefstandLaufen(meta.id)}
                  >
                    Einzeln prüfen
                  </button>
                </div>
              </div>

              <h4>{titel}</h4>
              <p className="cw-klein cw-muted">{kurzbeschreibung}</p>

              {erg && (
                <p className="cw-klein">
                  <strong>Ergebnis:</strong> {erg.zusammenfassung}
                </p>
              )}

              {erg && erg.befunde.length > 0 && (
                <ul className="cw-liste cw-liste-warn cw-klein">
                  {erg.befunde.map((befund, idx) => (
                    <li key={`${meta.id}-befund-${idx}`}>{befund}</li>
                  ))}
                </ul>
              )}

              {erg && (
                <details>
                  <summary className="cw-klein cw-muted">JSON-Nachweis anzeigen</summary>
                  <pre className="cw-pre">
                    {JSON.stringify(
                      {
                        ...erg.nachweis,
                        bestanden: erg.bestanden,
                        laufzeit_ms: erg.laufzeit_ms,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              )}
            </article>
          );
        })}
      </section>

      <ModellBenchmarkBereich />
    </div>
  );
}
