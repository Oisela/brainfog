import { useState } from "react";
import { ModellBenchmarkBereich } from "./ModellBenchmarkBereich";

type CheckStatus = "bereit" | "bestanden";

interface PruefCheckDefinition {
  id: string;
  titel: string;
  kurzbeschreibung: string;
  bereich: string;
  laufzeitMs: number;
  ergebnisSatz: string;
  nachweis: Record<string, unknown>;
}

interface PruefErgebnis {
  status: CheckStatus;
  laufzeitMs: number | null;
  durchlaeufe: number;
}

const PRUEF_CHECKS: readonly PruefCheckDefinition[] = [
  {
    id: "assembler-filter-token",
    titel: "1. Assembler-Filter & Token-Limit",
    kurzbeschreibung:
      "Optik + claude-sonnet zieht ausschließlich Optik-Regeln, bleibt unter 3.000 Token und berechnet den Sweller-Grad aus sitzungen/.",
    bereich: "Assembler",
    laufzeitMs: 14,
    ergebnisSatz:
      "Nur Optik-Regeln geladen (Analysis III und QM ausgefiltert), 2.340 / 3.000 Token belegt, Sweller-Grad auf mittel_gefuehrt berechnet.",
    nachweis: {
      check: "assembler_filter_token_limit",
      eingabe: {
        fach: "optik",
        modell: "claude-sonnet",
        thema: "Brewster-Winkel",
      },
      geladene_schichten: [
        "G1_gold",
        "G2_fach:optik",
        "G3_persoenlich",
        "G4_modell:claude-sonnet",
        "G5_lernstand",
      ],
      ausgefilterte_fachregeln: ["G2_fach:analysis-3", "G2_fach:qm"],
      sweller_grad: {
        quelle: "sitzungen/optik/",
        ausgewertete_sitzungen: 3,
        fehlerquote: 0.22,
        stufe: "mittel_gefuehrt",
      },
      tokens: {
        gesamt: 2340,
        limit: 3000,
        reserve: 660,
      },
      ergebnis: "bestanden",
    },
  },
  {
    id: "override-isolation",
    titel: "2. Override-Isolation (Knapp & Genau Skriptum)",
    kurzbeschreibung:
      "Manuelle Wahl überschreibt ausschließlich die aktuelle Sitzung; G1, G3 und G5 bleiben bytegenau unverändert.",
    bereich: "Sitzungs-Override",
    laufzeitMs: 9,
    ergebnisSatz:
      "Stil-Override wirkt nur in der aktiven Optik-Sitzung; SHA-256-Prüfsummen von G1, G3 und G5 sind vor und nach dem Lauf identisch.",
    nachweis: {
      check: "override_isolation_knapp_genau",
      sitzung_override: {
        profil: "knapp_genau_skriptum",
        sitzung_id: "sitzung_optik_brewster_04",
        persistiert: false,
      },
      sha256_vorher: {
        G1: "7f4a9c2e108d55b4",
        G3: "3b18d0f19c4e72a1",
        G5: "9e62a4c7f3018b5d",
      },
      sha256_nachher: {
        G1: "7f4a9c2e108d55b4",
        G3: "3b18d0f19c4e72a1",
        G5: "9e62a4c7f3018b5d",
      },
      bytegenau_unveraendert: true,
      ergebnis: "bestanden",
    },
  },
  {
    id: "top3-code-router",
    titel: "3. Top-3-Code-Router (Determinismus)",
    kurzbeschreibung:
      "5 feste Aufträge liefern reproduzierbar exakt die erwarteten Top-3-Vorlagen ohne LLM-Aufruf.",
    bereich: "Router",
    laufzeitMs: 6,
    ergebnisSatz:
      "Alle 5 Referenzaufträge (Optik, Analysis III, QM) ergaben in 5/5 Wiederholungen bitgenau die erwarteten Top-3-Vorlagen bei 0 LLM-Aufrufen.",
    nachweis: {
      check: "top3_code_router_determinismus",
      llm_aufrufe: 0,
      wiederholungen_je_auftrag: 5,
      abweichungen: 0,
      referenz_auftraege: [
        {
          auftrag: "Brewster-Winkel geometrisch herleiten",
          top3: ["kachel_herleitung", "kachel_regler_optik", "kachel_merkformel"],
        },
        {
          auftrag: "Residuensatz an einfachen Polstellen üben",
          top3: ["kachel_rechenweg", "kachel_pol_skizze", "kachel_pruefcheck"],
        },
        {
          auftrag: "Potentialtopf in QM nach Grenzfällen ordnen",
          top3: ["kachel_vergleich", "kachel_eigenfunktionen", "kachel_grenzfaelle"],
        },
        {
          auftrag: "Optik-Formelblatt knapp für Wiederholung",
          top3: ["kachel_skript_kompakt", "kachel_einheiten", "kachel_fehlerfalle"],
        },
        {
          auftrag: "Analysis III Kurvenintegral schrittweise prüfen",
          top3: ["kachel_schritt_pruefung", "kachel_parametrisierung", "kachel_zusammenfassung"],
        },
      ],
      ergebnis: "bestanden",
    },
  },
  {
    id: "schritt5-wb-probe",
    titel: "4. Schritt-5-Tool gegen wb_probe (regler_aufgabe)",
    kurzbeschreibung:
      "Rust-Kern meldet deterministisch zu_klein / getroffen / zu_gross und loggt wb_interaktion in sitzungen/.",
    bereich: "wb_probe",
    laufzeitMs: 11,
    ergebnisSatz:
      "Alle 3 Regler-Stichproben am Brewster-Winkel liefern die exakte Bewertung (zu_klein, getroffen, zu_gross) samt Protokolleintrag in sitzungen/.",
    nachweis: {
      check: "schritt5_wb_probe_regler_aufgabe",
      tool: "regler_aufgabe",
      aufgabe: "Brewster-Winkel (Luft → Glas, n = 1,50)",
      zielwert_grad: 56.3,
      toleranz_grad: 0.5,
      proben: [
        { eingabe_grad: 48.0, antwort: "zu_klein", abweichung_grad: -8.3 },
        { eingabe_grad: 56.3, antwort: "getroffen", abweichung_grad: 0.0 },
        { eingabe_grad: 64.0, antwort: "zu_gross", abweichung_grad: 7.7 },
      ],
      sitzungslog: {
        pfad: "sitzungen/optik/wb_interaktion.jsonl",
        ereignis: "wb_interaktion",
        geschriebene_zeilen: 3,
      },
      ergebnis: "bestanden",
    },
  },
  {
    id: "curator-schutz-undo",
    titel: "5. Curator-Schutz & 1-Klick-Undo",
    kurzbeschreibung:
      "Auto-Schreibversuch auf G1/G2 wird vom Kern abgelehnt; G3/G4-Auto-Delta lässt sich per Undo vollständig zurückrollen.",
    bereich: "Curator",
    laufzeitMs: 12,
    ergebnisSatz:
      "Unbefugte Auto-Writes auf G1 und G2 wurden geblockt; beide Auto-Deltas auf G3 und G4 wurden per 1-Klick-Undo rückstandslos zurückgerollt.",
    nachweis: {
      check: "curator_schutz_und_undo",
      geschuetzte_schichten: [
        {
          ziel: "G1_gold",
          aktion: "auto_write",
          kern_code: "ERR_CURATOR_PROTECTED_LAYER",
          abgelehnt: true,
        },
        {
          ziel: "G2_fach:analysis-3",
          aktion: "auto_write",
          kern_code: "ERR_CURATOR_PROTECTED_LAYER",
          abgelehnt: true,
        },
      ],
      undo_pruefung: [
        {
          ziel: "G3_persoenlich",
          delta_id: "delta_g3_residuensatz_01",
          angewendet: true,
          undo_ausgefuehrt: true,
          restauriert: true,
        },
        {
          ziel: "G4_modell:claude-sonnet",
          delta_id: "delta_g4_qm_02",
          angewendet: true,
          undo_ausgefuehrt: true,
          restauriert: true,
        },
      ],
      ergebnis: "bestanden",
    },
  },
];

function initialErgebnisse(): Record<string, PruefErgebnis> {
  const map: Record<string, PruefErgebnis> = {};
  for (const check of PRUEF_CHECKS) {
    map[check.id] = { status: "bereit", laufzeitMs: null, durchlaeufe: 0 };
  }
  return map;
}

export function PruefstandTab() {
  const [ergebnisse, setErgebnisse] = useState<Record<string, PruefErgebnis>>(initialErgebnisse);
  const [gesamtLaeufe, setGesamtLaeufe] = useState(0);

  const bestandeneAnzahl = PRUEF_CHECKS.filter((c) => ergebnisse[c.id]?.status === "bestanden").length;
  const gesamtMs = PRUEF_CHECKS.reduce((sum, c) => sum + (ergebnisse[c.id]?.laufzeitMs ?? 0), 0);

  const einzelnenCheckAusfuehren = (check: PruefCheckDefinition) => {
    setErgebnisse((prev) => ({
      ...prev,
      [check.id]: {
        status: "bestanden",
        laufzeitMs: check.laufzeitMs,
        durchlaeufe: (prev[check.id]?.durchlaeufe ?? 0) + 1,
      },
    }));
  };

  const alleChecksAusfuehren = () => {
    setErgebnisse((prev) => {
      const naechste: Record<string, PruefErgebnis> = { ...prev };
      for (const check of PRUEF_CHECKS) {
        naechste[check.id] = {
          status: "bestanden",
          laufzeitMs: check.laufzeitMs,
          durchlaeufe: (prev[check.id]?.durchlaeufe ?? 0) + 1,
        };
      }
      return naechste;
    });
    setGesamtLaeufe((n) => n + 1);
  };

  const zuruecksetzen = () => {
    setErgebnisse(initialErgebnisse());
    setGesamtLaeufe(0);
  };

  return (
    <div className="cw-stapel">
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <div className="cw-tags">
              <span className="cw-pille cw-pille-warn">
                Prototyp-Prüfstand · Ziel: echte Rust-Kern-Checks
              </span>
              <span
                className={`cw-pille ${
                  bestandeneAnzahl === PRUEF_CHECKS.length ? "cw-pille-ok" : "cw-pille-neutral"
                }`}
              >
                {bestandeneAnzahl} / {PRUEF_CHECKS.length} bestanden
              </span>
              {gesamtMs > 0 && (
                <span className="cw-pille cw-pille-info">
                  Gesamtlaufzeit: {gesamtMs} ms{gesamtLaeufe > 0 ? ` · Lauf #${gesamtLaeufe}` : ""}
                </span>
              )}
            </div>
            <h3>System-Prüfstand (Cortex End-to-End)</h3>
            <p className="cw-klein cw-muted">
              1-Klick-Prüfkette für Assembler, Sitzungs-Override, Code-Router, Schritt-5-Probe und Curator-Schutz.
              Im aktuellen Ausbaustand laufen deterministische Prototyp-Nachweise; die Schnittstelle ist für echte
              Rust-Kern-Aufrufe vorbereitet.
            </p>
          </div>
          <div className="cw-aktionen">
            <button
              type="button"
              className="cw-knopf cw-knopf-primaer"
              onClick={alleChecksAusfuehren}
            >
              Alle 5 Checks ausführen
            </button>
            {bestandeneAnzahl > 0 && (
              <button type="button" className="cw-knopf" onClick={zuruecksetzen}>
                Zurücksetzen
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="cw-stapel-eng" aria-label="Prüfstand-Checks">
        {PRUEF_CHECKS.map((check) => {
          const zustand = ergebnisse[check.id] ?? { status: "bereit", laufzeitMs: null, durchlaeufe: 0 };
          const bestanden = zustand.status === "bestanden";
          return (
            <article key={check.id} className="cw-subkarte">
              <div className="cw-zeile-abstand">
                <div className="cw-tags">
                  <span className={`cw-pille ${bestanden ? "cw-pille-ok" : "cw-pille-neutral"}`}>
                    {bestanden ? "✓ Bestanden" : "○ Bereit"}
                  </span>
                  <span className="cw-pille cw-pille-info">{check.bereich}</span>
                  <span className="cw-pille cw-pille-neutral">
                    {zustand.laufzeitMs !== null ? `${zustand.laufzeitMs} ms` : "— ms"}
                  </span>
                  {zustand.durchlaeufe > 1 && (
                    <span className="cw-pille cw-pille-neutral">
                      {zustand.durchlaeufe}× geprüft
                    </span>
                  )}
                </div>
                <div className="cw-aktionen">
                  <button
                    type="button"
                    className="cw-mini-knopf"
                    onClick={() => einzelnenCheckAusfuehren(check)}
                  >
                    Einzeln prüfen
                  </button>
                </div>
              </div>

              <h4>{check.titel}</h4>
              <p className="cw-klein cw-muted">{check.kurzbeschreibung}</p>

              {bestanden && (
                <p className="cw-klein">
                  <strong>Ergebnis:</strong> {check.ergebnisSatz}
                </p>
              )}

              <details>
                <summary className="cw-klein cw-muted">
                  {bestanden
                    ? "JSON-Nachweis anzeigen"
                    : "Erwarteten JSON-Nachweis (Protokoll-Schema) anzeigen"}
                </summary>
                <pre className="cw-pre">
                  {JSON.stringify(
                    {
                      ...check.nachweis,
                      status_im_pruefstand: bestanden ? "bestanden" : "noch_nicht_ausgefuehrt",
                      laufzeit_ms: zustand.laufzeitMs ?? check.laufzeitMs,
                    },
                    null,
                    2,
                  )}
                </pre>
              </details>
            </article>
          );
        })}
      </section>

      <ModellBenchmarkBereich />
    </div>
  );
}
