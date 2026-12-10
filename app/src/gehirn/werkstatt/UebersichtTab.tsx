import { useState } from "react";
import type { AdminAbBereich } from "./AdminRegieDaten";
import {
  berechneFuehrungsGrad,
  GEDAECHTNISSE,
  ZUGRIFFS_MATRIX,
  type CortexThemaStand,
  type DeltaBaustein,
  type Ebene,
  type GedaechtnisInfo,
  type VorlageGrundtyp,
} from "./daten";

const GRUPPEN_REIHENFOLGE: readonly VorlageGrundtyp["gruppe"][] = [
  "Funktionen & Änderung",
  "Raum, Felder & Vektoren",
  "Wellen, Phase & Komplexes",
  "Geometrie & Strahlen",
  "Herleitung & Struktur",
  "Energie & Zustände",
  "3D & Simulation",
  "Abfrage & Überprüfen",
];

const PFEIL_INFOS: Record<string, string> = {
  "g-zu-assembler":
    "Gedächtnisse → Rust-Assembler: Deterministischer Code zieht nur relevante Bausteine aus G1–G5 + Top-3-Vorlagen (< 3.000 Token).",
  "assembler-zu-tutor":
    "Rust-Assembler → Tutor: Übergibt ein fertiges kompaktes Briefing inkl. Sweller-Führungsgrad & 5-Fragen-Checkliste.",
  "feedback-zu-reflector":
    "Feedback & A/B → Reflector (Hintergrund-KI): Läuft erst nach Sitzungsende mit 0 Chat-Token; wertet Hänger, Messen-Stand & A/B-Urteile aus.",
  "curator-zu-g":
    "Curator → G3/G4 (Auto + 1-Klick-Undo) · G1/G2 nur nach deiner Freigabe: Hält den Gold-Kern stabil und verhindert Prompt-Drift.",
};

/**
 * Full Tutor-Werkstatt overview inside Einstellungen (original Cortex architecture view):
 * clickable 4-stage architecture map, 2-column categorization (Playbook + 17 Template types),
 * G1–G6 memory inspector, subject mastery tabs (G5), and actor access matrix.
 */
export function UebersichtTab({
  bausteine,
  katalog,
  themen,
  offeneDiffs,
  onStartIndividuellAb,
  onStartAdminAb,
  onStartAdminAbBereich,
  onOeffneAssemblerFuer,
  onOeffneReflector,
  onOeffnePlaybookEbene,
  onOeffneVorlagen,
}: {
  bausteine: readonly DeltaBaustein[];
  katalog: readonly VorlageGrundtyp[];
  themen: readonly CortexThemaStand[];
  offeneDiffs: number;
  onStartIndividuellAb: () => void;
  onStartAdminAb?: () => void;
  onStartAdminAbBereich?: (bereich: AdminAbBereich) => void;
  onOeffneAssemblerFuer: (themaId: string) => void;
  onOeffneReflector: () => void;
  onOeffnePlaybookEbene: (ebene: Ebene | "alle") => void;
  onOeffneVorlagen: () => void;
}) {
  const [gewaehltG, setGewaehltG] = useState<GedaechtnisInfo["id"]>("G1");
  const [gewaehltThemaId, setGewaehltThemaId] = useState<string>(themen[0]?.id ?? "");
  const [gewaehltPfeil, setGewaehltPfeil] = useState<string | null>(null);

  const aktivGold = bausteine.filter((b) => b.aktiv && b.ebene === "gold").length;
  const aktivModus = bausteine.filter((b) => b.aktiv && b.ebene === "modus").length;
  const aktivFach = bausteine.filter((b) => b.aktiv && b.ebene === "fach").length;
  const aktivPers = bausteine.filter((b) => b.aktiv && b.ebene === "persoenlich").length;
  const aktivModell = bausteine.filter((b) => b.aktiv && b.ebene === "modell").length;

  const gInfo = GEDAECHTNISSE.find((g) => g.id === gewaehltG) ?? GEDAECHTNISSE[0];
  const thema = themen.find((t) => t.id === gewaehltThemaId) ?? themen[0];
  const fuehrung = thema ? berechneFuehrungsGrad(thema) : null;

  return (
    <div className="cw-stapel">
      {/* Proaktiver Trigger + Reflector-Status */}
      <div className="cw-banner-zeile">
        <div className="cw-banner cw-banner-warn">
          <div>
            <strong>Proaktiver Cortex-Trigger:</strong> Bei <code>herleitung-fluss</code> gab es in den letzten 7 Tagen{" "}
            <strong>3× Hänger</strong> (Optik &amp; Analysis III).
            <div className="cw-klein cw-muted">
              Statt blind Regeln anzuhängen: kurzes individuelles A/B-Training (60 Sek.) kalibriert deinen Herleitungs-Stil.
            </div>
          </div>
          <div className="cw-aktionen">
            <button type="button" className="cw-knopf cw-knopf-primaer" onClick={onStartIndividuellAb}>
              Individuelles A/B (im Gehirn) →
            </button>
            {onStartAdminAb && (
              <button type="button" className="cw-knopf" onClick={onStartAdminAb}>
                Admin-A/B hier öffnen
              </button>
            )}
          </div>
        </div>

        <div className="cw-banner">
          <div>
            <strong>Reflector &amp; Curator:</strong> {offeneDiffs} offene Delta-Vorschläge warten auf dein OK.
            <div className="cw-klein cw-muted">
              Keine stillen Überschreibungen am Gold-Kern — jeder neue oder geschärfte Baustein läuft über Diff &amp; Verlauf.
            </div>
          </div>
          <button type="button" className="cw-knopf" onClick={onOeffneReflector}>
            Diffs ansehen ({offeneDiffs})
          </button>
        </div>
      </div>

      {/* Anklickbare Architektur-Karte (exakt das 4-Spalten-Systembild) */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Wie der Cortex als System arbeitet (anklickbare Architektur-Karte)</h3>
            <p className="cw-klein cw-muted">
              Auf einen Blick: <strong>Code sammelt aus 6 Gedächtnissen ein schlankes Paket</strong> →{" "}
              <strong>Tutor erklärt</strong> → <strong>Hintergrund-Reflector &amp; Curator schlagen kleine Delta-Updates vor</strong> →{" "}
              <strong>du bestätigst</strong>. Klick auf jeden Block öffnet den passenden Bereich.
            </p>
          </div>
        </div>

        <svg
          className="cw-arch-svg"
          viewBox="0 0 980 286"
          role="img"
          aria-label="Architektur-Karte: 6 Gedächtnisse, Rust-Cortex-Assembler, Lernstunde und Hintergrund-Pflege"
        >
          <defs>
            <marker id="cw-arch-pfeil" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--muted)" />
            </marker>
          </defs>

          {/* Spalte 1: 6 Gedächtnisse */}
          <rect x="8" y="12" width="268" height="238" rx="4" fill="var(--paper)" stroke="var(--rule-stark)" strokeWidth="1.2" />
          <text x="22" y="34" fontSize="11" fontWeight="700" fill="var(--muted)" letterSpacing="0.04em">
            6 GEDÄCHTNISSE (REPO / VAULT / LOGS)
          </text>

          <g className="cw-svg-klick" onClick={() => onOeffnePlaybookEbene("gold")}>
            <rect x="20" y="48" width="118" height="54" rx="4" fill="var(--sheet)" stroke="var(--x1)" strokeWidth="1.3" />
            <text x="30" y="70" fontSize="12" fontWeight="700" fill="var(--ink)">G1 Gold-Kern</text>
            <text x="30" y="88" fontSize="10.5" fill="var(--muted)">{aktivGold} fest · Repo</text>
          </g>

          <g className="cw-svg-klick" onClick={onOeffneVorlagen}>
            <rect x="146" y="48" width="118" height="54" rx="4" fill="var(--sheet)" stroke="var(--x1)" strokeWidth="1.3" />
            <text x="156" y="70" fontSize="12" fontWeight="700" fill="var(--ink)">G2 Vorlagen</text>
            <text x="156" y="88" fontSize="10.5" fill="var(--muted)">{katalog.length}+ Typen → Top 3</text>
          </g>

          <g className="cw-svg-klick" onClick={() => onOeffnePlaybookEbene("persoenlich")}>
            <rect x="20" y="112" width="118" height="54" rx="4" fill="var(--sheet)" stroke="var(--ok)" strokeWidth="1.3" />
            <text x="30" y="134" fontSize="12" fontWeight="700" fill="var(--ink)">G3 Global</text>
            <text x="30" y="152" fontSize="10.5" fill="var(--muted)">{aktivPers}/15 · Vault</text>
          </g>

          <g className="cw-svg-klick" onClick={() => onOeffnePlaybookEbene("fach")}>
            <rect x="146" y="112" width="118" height="54" rx="4" fill="var(--sheet)" stroke="var(--ok)" strokeWidth="1.3" />
            <text x="156" y="134" fontSize="12" fontWeight="700" fill="var(--ink)">G4 Fach</text>
            <text x="156" y="152" fontSize="10.5" fill="var(--muted)">{aktivFach} Regeln · Vault</text>
          </g>

          <g className="cw-svg-klick" onClick={() => setGewaehltG("G5")}>
            <rect x="20" y="176" width="118" height="58" rx="4" fill="var(--sheet)" stroke="var(--rule-stark)" strokeWidth="1.2" />
            <text x="30" y="196" fontSize="12" fontWeight="700" fill="var(--ink)">G5 Stand</text>
            <text x="30" y="212" fontSize="10" fill="var(--muted)">Lang-/Kurzzeit</text>
            <text x="30" y="226" fontSize="10" fill="var(--muted)">cortex_frage</text>
          </g>

          <g className="cw-svg-klick" onClick={onOeffneReflector}>
            <rect x="146" y="176" width="118" height="58" rx="4" fill="var(--sheet)" stroke="var(--due)" strokeWidth="1.3" />
            <text x="156" y="196" fontSize="12" fontWeight="700" fill="var(--due)">G6 Pflege</text>
            <text x="156" y="212" fontSize="10" fill="var(--muted)">{offeneDiffs} offene Diffs</text>
            <text x="156" y="226" fontSize="10" fill="var(--muted)">0 Token im Chat</text>
          </g>

          {/* Pfeil 1 → 2 (klickbar, 90°) */}
          <g className="cw-svg-klick" onClick={() => setGewaehltPfeil("g-zu-assembler")}>
            <path d="M 276 130 L 306 130" fill="none" stroke="transparent" strokeWidth="14" />
            <path
              d="M 276 130 L 306 130"
              fill="none"
              stroke={gewaehltPfeil === "g-zu-assembler" ? "var(--accent)" : "var(--muted)"}
              strokeWidth={gewaehltPfeil === "g-zu-assembler" ? "2.4" : "1.6"}
              markerEnd="url(#cw-arch-pfeil)"
            />
          </g>

          {/* Spalte 2: Code vor KI (Rust-Kern) */}
          <g className="cw-svg-klick" onClick={() => thema && onOeffneAssemblerFuer(thema.id)}>
            <rect x="310" y="12" width="206" height="238" rx="4" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.5" />
            <text x="324" y="34" fontSize="11" fontWeight="700" fill="var(--accent)" letterSpacing="0.04em">
              CODE VOR KI (RUST-KERN)
            </text>
            <rect x="322" y="48" width="182" height="186" rx="4" fill="var(--sheet)" stroke="var(--rule)" strokeWidth="1.1" />
            <text x="334" y="72" fontSize="13" fontWeight="700" fill="var(--ink)">Cortex-Assembler</text>
            <text x="334" y="96" fontSize="11" fill="var(--muted)">• Filtert nach Fach &amp; Modus</text>
            <text x="334" y="114" fontSize="11" fill="var(--muted)">• Top-3-Vorlagen-Router</text>
            <text x="334" y="132" fontSize="11" fill="var(--muted)">• Sweller Führungs-Grad</text>
            <text x="334" y="150" fontSize="11" fill="var(--muted)">• 5-Fragen-Checkliste</text>
            <text x="334" y="168" fontSize="11" fill="var(--muted)">• Kürzen / Streichen</text>
            <rect x="334" y="192" width="158" height="26" rx="3" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1" />
            <text x="413" y="209" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--accent)">
              Paket &lt; 3.000 Token
            </text>
          </g>

          {/* Pfeil 2 → 3 (klickbar, 90°) */}
          <g className="cw-svg-klick" onClick={() => setGewaehltPfeil("assembler-zu-tutor")}>
            <path d="M 516 90 L 544 90" fill="none" stroke="transparent" strokeWidth="14" />
            <path
              d="M 516 90 L 544 90"
              fill="none"
              stroke={gewaehltPfeil === "assembler-zu-tutor" ? "var(--accent)" : "var(--muted)"}
              strokeWidth={gewaehltPfeil === "assembler-zu-tutor" ? "2.4" : "1.6"}
              markerEnd="url(#cw-arch-pfeil)"
            />
          </g>

          {/* Spalte 3: Lernstunde (Generator) */}
          <rect x="548" y="12" width="186" height="238" rx="4" fill="var(--paper)" stroke="var(--rule-stark)" strokeWidth="1.2" />
          <text x="562" y="34" fontSize="11" fontWeight="700" fill="var(--muted)" letterSpacing="0.04em">
            LERNSTUNDE (GENERATOR)
          </text>

          <g className="cw-svg-klick" onClick={() => thema && onOeffneAssemblerFuer(thema.id)}>
            <rect x="560" y="48" width="162" height="84" rx="4" fill="var(--sheet)" stroke="var(--rule)" strokeWidth="1.1" />
            <text x="572" y="72" fontSize="12.5" fontWeight="700" fill="var(--ink)">Tutor (Generator)</text>
            <text x="572" y="92" fontSize="10.5" fill="var(--muted)">Denkt 5 Fragen durch,</text>
            <text x="572" y="108" fontSize="10.5" fill="var(--muted)">baut Kachel &amp; Drehbuch</text>
          </g>

          <g className="cw-svg-klick" onClick={onStartAdminAb ?? onStartIndividuellAb}>
            <rect x="560" y="144" width="162" height="90" rx="4" fill="var(--sheet)" stroke="var(--ok)" strokeWidth="1.2" />
            <text x="572" y="168" fontSize="12.5" fontWeight="700" fill="var(--ink)">Feedback &amp; A/B</text>
            <text x="572" y="188" fontSize="10.5" fill="var(--muted)">Abschluss-Rating, Hänger,</text>
            <text x="572" y="204" fontSize="10.5" fill="var(--muted)">Admin- &amp; Nutzer-A/B</text>
          </g>

          {/* Pfeil 3 → 4 (sauber 90°-orthogonal & klickbar!) */}
          <g className="cw-svg-klick" onClick={() => setGewaehltPfeil("feedback-zu-reflector")}>
            <path d="M 734 188 L 750 188 L 750 92 L 762 92" fill="none" stroke="transparent" strokeWidth="14" />
            <path
              d="M 734 188 L 750 188 L 750 92 L 762 92"
              fill="none"
              stroke={gewaehltPfeil === "feedback-zu-reflector" ? "var(--accent)" : "var(--muted)"}
              strokeWidth={gewaehltPfeil === "feedback-zu-reflector" ? "2.4" : "1.6"}
              markerEnd="url(#cw-arch-pfeil)"
            />
          </g>

          {/* Spalte 4: Hintergrund-Pflege (ACE) */}
          <rect x="766" y="12" width="206" height="238" rx="4" fill="var(--paper)" stroke="var(--due)" strokeWidth="1.2" strokeDasharray="5 4" />
          <text x="780" y="34" fontSize="11" fontWeight="700" fill="var(--due)" letterSpacing="0.04em">
            HINTERGRUND-PFLEGE (ACE)
          </text>

          <g className="cw-svg-klick" onClick={onOeffneReflector}>
            <rect x="778" y="48" width="182" height="86" rx="4" fill="var(--sheet)" stroke="var(--due)" strokeWidth="1.2" />
            <text x="790" y="70" fontSize="12" fontWeight="700" fill="var(--due)">Reflector (Hintergrund-KI)</text>
            <text x="790" y="90" fontSize="10.5" fill="var(--muted)">Liest Logs, Hänger &amp; Feedback</text>
            <text x="790" y="106" fontSize="10.5" fill="var(--muted)">→ diagnostiziert Ursache</text>
          </g>

          <g className="cw-svg-klick" onClick={onOeffneReflector}>
            <rect x="778" y="144" width="182" height="90" rx="4" fill="var(--sheet)" stroke="var(--rule-stark)" strokeWidth="1.2" />
            <text x="790" y="166" fontSize="12" fontWeight="700" fill="var(--ink)">Curator (Delta-Diff)</text>
            <text x="790" y="186" fontSize="10.5" fill="var(--muted)">G3/G4 auto (+ Undo),</text>
            <text x="790" y="202" fontSize="10.5" fill="var(--muted)">prüft Budget &amp; G1-Schutz</text>
          </g>

          {/* Rückkopplungs-Linie unten (90°-orthogonal & klickbar!) */}
          <g className="cw-svg-klick" onClick={() => setGewaehltPfeil("curator-zu-g")}>
            <path d="M 868 250 L 868 274 L 142 274 L 142 252" fill="none" stroke="transparent" strokeWidth="14" />
            <path
              d="M 868 250 L 868 274 L 142 274 L 142 252"
              fill="none"
              stroke={gewaehltPfeil === "curator-zu-g" ? "var(--accent)" : "var(--muted)"}
              strokeWidth={gewaehltPfeil === "curator-zu-g" ? "2.4" : "1.4"}
              strokeDasharray="4 4"
              markerEnd="url(#cw-arch-pfeil)"
            />
          </g>
          <text x="505" y="269" textAnchor="middle" fontSize="10" fill="var(--muted)">
            Delta-Rückfluss in G3 / G4 (Auto + Undo) · G1/G2 nur nach OK (Pfeile anklickbar)
          </text>
        </svg>
        {gewaehltPfeil && PFEIL_INFOS[gewaehltPfeil] && (
          <div className="cw-subkarte cw-subkarte-fokus">
            <div className="cw-zeile-abstand">
              <span className="cw-klein">{PFEIL_INFOS[gewaehltPfeil]}</span>
              <button type="button" className="cw-mini-knopf" onClick={() => setGewaehltPfeil(null)}>
                ×
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Wie der Cortex kategorisiert (exakt die 2-spaltige Live-Bestands-Ansicht) */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Wie der Cortex kategorisiert (Live-Bestand je Kategorie)</h3>
            <p className="cw-klein cw-muted">
              Jeder Baustein und jede Vorlage sitzt in genau einer Kategorie — Klick springt direkt in die gefilterte Ansicht.
            </p>
          </div>
        </div>

        <div className="cw-spalten-2">
          <div className="cw-subkarte">
            <h4>Playbook-Kategorien (Delta-Bausteine)</h4>
            <div className="cw-kat-grid">
              <button type="button" className="cw-kat-chip" onClick={() => onOeffnePlaybookEbene("gold")}>
                <div className="cw-zeile-abstand">
                  <strong>G1 Gold-Kern (fest)</strong>
                  <span className="cw-pille cw-pille-info">{aktivGold} aktiv</span>
                </div>
                <span className="cw-klein cw-muted">App-Release</span>
              </button>
              <button type="button" className="cw-kat-chip" onClick={() => onOeffnePlaybookEbene("modus")}>
                <div className="cw-zeile-abstand">
                  <strong>Modus-Bausteine</strong>
                  <span className="cw-pille cw-pille-info">{aktivModus} aktiv</span>
                </div>
                <span className="cw-klein cw-muted">Lektion/Übung/VO</span>
              </button>
              <button type="button" className="cw-kat-chip" onClick={() => onOeffnePlaybookEbene("fach")}>
                <div className="cw-zeile-abstand">
                  <strong>G4 Fach-Cortex</strong>
                  <span className="cw-pille cw-pille-info">{aktivFach} aktiv</span>
                </div>
                <span className="cw-klein cw-muted">Optik · Ana3 · QM</span>
              </button>
              <button type="button" className="cw-kat-chip" onClick={() => onOeffnePlaybookEbene("persoenlich")}>
                <div className="cw-zeile-abstand">
                  <strong>G3 Persönlicher Stil</strong>
                  <span className="cw-pille cw-pille-ok">{aktivPers} aktiv</span>
                </div>
                <span className="cw-klein cw-muted">global · Vault</span>
              </button>
              <button type="button" className="cw-kat-chip" onClick={() => onOeffnePlaybookEbene("modell")}>
                <div className="cw-zeile-abstand">
                  <strong>G3 Modell-Zusatz</strong>
                  <span className="cw-pille cw-pille-info">{aktivModell} aktiv</span>
                </div>
                <span className="cw-klein cw-muted">Claude · Gemini</span>
              </button>
            </div>
          </div>

          <div className="cw-subkarte">
            <h4>Kachel-Vorlagen nach kognitiver Funktion ({katalog.length} Grundmuster)</h4>
            <div className="cw-kat-grid">
              {GRUPPEN_REIHENFOLGE.map((gruppe) => {
                const anzahl = katalog.filter((v) => v.gruppe === gruppe).length;
                return (
                  <button key={gruppe} type="button" className="cw-kat-chip" onClick={onOeffneVorlagen}>
                    <div className="cw-zeile-abstand">
                      <strong>{gruppe}</strong>
                      <span className="cw-pille cw-pille-ok">{anzahl} Typen</span>
                    </div>
                    <span className="cw-klein cw-muted">Top-3-Code-Router fähig</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Die 6 Gedächtnisse im Detail (G1–G6) + Inspektor */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Die 6 Gedächtnisse im Detail (G1–G6)</h3>
            <p className="cw-klein cw-muted">
              Klick auf eine Kachel zeigt Speicherort, Update-Verhalten, CX-Bezug und echte Beispiele.
            </p>
          </div>
        </div>

        <div className="cw-g-grid">
          {GEDAECHTNISSE.map((g) => (
            <button
              key={g.id}
              type="button"
              className={`cw-g-kachel${gewaehltG === g.id ? " aktiv" : ""}`}
              onClick={() => setGewaehltG(g.id)}
            >
              <div className="cw-g-oben">
                <span className="cw-g-id">{g.id}</span>
                <span className="cw-pille cw-pille-neutral">{g.cxBezug}</span>
              </div>
              <strong>{g.name}</strong>
              <span className="cw-klein cw-muted">{g.kurz}</span>
            </button>
          ))}
        </div>

        <div className="cw-inspektor">
          <div className="cw-inspektor-kopf">
            <h4>
              {gInfo.id} — {gInfo.name}
            </h4>
            <span className="cw-pille cw-pille-info">{gInfo.ort}</span>
          </div>
          <p className="cw-klein">
            <strong>Kurz gesagt (Alltag):</strong> {gInfo.alltagKurz}
          </p>
          <p className="cw-klein cw-muted">
            <strong>Wo trainiere / ändere ich das?</strong> {gInfo.woTrainieren}
          </p>
          <div className="cw-aktionen">
            {gInfo.id === "G1" && onStartAdminAbBereich && (
              <>
                <button
                  type="button"
                  className="cw-knopf cw-knopf-primaer"
                  onClick={() => onStartAdminAbBereich("regie")}
                >
                  In Admin-A/B: Wann / Wo / Wie trainieren →
                </button>
                <button
                  type="button"
                  className="cw-knopf"
                  onClick={() => onStartAdminAbBereich("minilektion")}
                >
                  Minilektionen (G1+G2) trainieren →
                </button>
              </>
            )}
            {gInfo.id === "G2" && (
              <>
                {onStartAdminAbBereich && (
                  <button
                    type="button"
                    className="cw-knopf cw-knopf-primaer"
                    onClick={() => onStartAdminAbBereich("kacheln")}
                  >
                    In Admin-A/B: Einzel-Kacheln trainieren →
                  </button>
                )}
                <button type="button" className="cw-knopf" onClick={onOeffneVorlagen}>
                  Vorlagen-Katalog ansehen →
                </button>
              </>
            )}
            {gInfo.id === "G3" && (
              <button type="button" className="cw-knopf cw-knopf-primaer" onClick={onStartIndividuellAb}>
                Im Gehirn: Individuelles A/B (Dein Stil) öffnen →
              </button>
            )}
            {gInfo.id === "G4" && (
              <button type="button" className="cw-knopf" onClick={() => onOeffnePlaybookEbene("fach")}>
                Fach-Regeln im Playbook ansehen →
              </button>
            )}
            {gInfo.id === "G5" && thema && (
              <button type="button" className="cw-knopf" onClick={() => onOeffneAssemblerFuer(thema.id)}>
                Aktuellen Stand im Live-Assembler prüfen →
              </button>
            )}
            {gInfo.id === "G6" && (
              <button type="button" className="cw-knopf" onClick={onOeffneReflector}>
                Curator-Diffs &amp; Verlauf öffnen →
              </button>
            )}
          </div>
          <p className="cw-klein">{gInfo.beschreibung}</p>
          <div className="cw-klein cw-muted">
            <strong>Budget / Schutz:</strong> {gInfo.budgetHinweis}
          </div>
          <ul className="cw-liste">
            {gInfo.beispielEintraege.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* Themen-Stand (G5) + Direkt-Sprung in Live-Assembler */}
      {thema && fuehrung && (
        <section className="cw-karte">
          <div className="cw-kopf">
            <div>
              <h3>Fächer &amp; aktueller Themen-Stand (G4 + G5)</h3>
              <p className="cw-klein cw-muted">
                Langzeit-Stand, 7-Tage-Kurzzeit-Check, Hänger und daraus berechneter Sweller-Führungsgrad.
              </p>
            </div>
            <button type="button" className="cw-knopf cw-knopf-primaer" onClick={() => onOeffneAssemblerFuer(thema.id)}>
              Im Live-Assembler prüfen →
            </button>
          </div>

          <div className="cw-themen-tabs">
            {themen.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`cw-thema-chip${t.id === thema.id ? " aktiv" : ""}`}
                onClick={() => setGewaehltThemaId(t.id)}
              >
                <div className="cw-zeile-abstand">
                  <strong>{t.fachName}</strong>
                  <span className={`cw-pille cw-prio-${t.pruefungsrelevanz}`}>{t.pruefungsrelevanz}</span>
                </div>
                <span className="cw-klein cw-muted">{t.titel}</span>
              </button>
            ))}
          </div>

          <div className="cw-thema-detail">
            <div className="cw-thema-meta">
              <span><strong>Skriptum:</strong> {thema.hauptskript}</span>
              <span><strong>Altprüfungen:</strong> {thema.altpruefungenText}</span>
              <span><strong>Hilfsmittel:</strong> {thema.hilfsmittel}</span>
            </div>

            <div className="cw-fuehrung-box">
              <strong>Sweller-Führungsgrad (Auto): {fuehrung.titel}</strong>
              <span className="cw-klein">{fuehrung.begruendung}</span>
            </div>

            <div className="cw-spalten-3">
              <div className="cw-subkarte">
                <h4>Sitzt sicher (Langzeit)</h4>
                <ul className="cw-liste cw-liste-ok">
                  {thema.langzeit.sitzt.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="cw-subkarte">
                <h4>Fehlt / nachfragen</h4>
                <ul className="cw-liste cw-liste-warn">
                  {thema.langzeit.fehlt.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </div>
              <div className="cw-subkarte">
                <h4>Kürzen / Streichen</h4>
                <ul className="cw-liste">
                  {thema.kuerzenStreichen.map((k) => (
                    <li key={k}>{k}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Zugriffs-Matrix */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Wer darf was fragen &amp; ändern? (Zugriffs-Matrix)</h3>
            <p className="cw-klein cw-muted">
              Klare Rollentrennung zwischen Rust-Assembler, Tutor-KI, Reflector/Curator und dir.
            </p>
          </div>
        </div>
        <div className="cw-tabelle-wrap">
          <table className="cw-tabelle">
            <thead>
              <tr>
                <th>Akteur</th>
                <th>G1 Gold</th>
                <th>G2 Vorlagen</th>
                <th>G3 Global</th>
                <th>G4 Fach</th>
                <th>G5 Stand</th>
                <th>G6 Pflege</th>
              </tr>
            </thead>
            <tbody>
              {ZUGRIFFS_MATRIX.map((z) => (
                <tr key={z.akteur}>
                  <td>
                    <strong>{z.akteur}</strong>
                    <div className="cw-klein cw-muted">{z.rolle}</div>
                  </td>
                  <td>{z.G1}</td>
                  <td>{z.G2}</td>
                  <td>{z.G3}</td>
                  <td>{z.G4}</td>
                  <td>{z.G5}</td>
                  <td>{z.G6}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
