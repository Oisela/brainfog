import { useState } from "react";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import type { AdminAbBereich } from "./AdminRegieDaten";
import {
  berechneFuehrungsGrad,
  gedaechtnisseFuer,
  VORLAGE_GRUPPEN,
  zugriffsMatrixFuer,
  type CortexThemaStand,
  type DeltaBaustein,
  type Ebene,
  type GedaechtnisInfo,
  type VorlageGrundtyp,
} from "./daten";

const PFEIL_INFOS: Record<string, { de: string; en: string }> = {
  "g-zu-assembler": {
    de: "Gedächtnisse → Rust-Assembler: Deterministischer Code zieht nur relevante Bausteine aus G1–G5 + Top-3-Vorlagen (< 3.000 Token).",
    en: "Memories → Rust Assembler: Deterministic code pulls only relevant blocks from G1–G5 + Top-3 templates (< 3,000 tokens).",
  },
  "assembler-zu-tutor": {
    de: "Rust-Assembler → Tutor: Übergibt ein fertiges kompaktes Briefing inkl. Sweller-Führungsgrad & 5-Fragen-Checkliste.",
    en: "Rust Assembler → Tutor: Hands over a compact briefing incl. Sweller guidance level & 5-question checklist.",
  },
  "feedback-zu-reflector": {
    de: "Feedback & A/B → Reflector (Hintergrund-KI): Läuft erst nach Sitzungsende mit 0 Chat-Token; wertet Hänger, Messen-Stand & A/B-Urteile aus.",
    en: "Feedback & A/B → Reflector (background AI): Runs after session end with 0 chat tokens; analyzes blockers, metrics & A/B ratings.",
  },
  "curator-zu-g": {
    de: "Curator → G3/G4 (Auto + 1-Klick-Undo) · G1/G2 nur nach deiner Freigabe: Hält den Gold-Kern stabil und verhindert Prompt-Drift.",
    en: "Curator → G3/G4 (Auto + 1-click Undo) · G1/G2 only with your approval: Keeps Gold Core stable and prevents prompt drift.",
  },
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
  const [sprache] = useAppSprache();
  const [gewaehltG, setGewaehltG] = useState<GedaechtnisInfo["id"]>("G1");
  const [gewaehltThemaId, setGewaehltThemaId] = useState<string>(themen[0]?.id ?? "");
  const [gewaehltPfeil, setGewaehltPfeil] = useState<string | null>(null);

  const aktivGold = bausteine.filter((b) => b.aktiv && b.ebene === "gold").length;
  const aktivModus = bausteine.filter((b) => b.aktiv && b.ebene === "modus").length;
  const aktivFach = bausteine.filter((b) => b.aktiv && b.ebene === "fach").length;
  const aktivPers = bausteine.filter((b) => b.aktiv && b.ebene === "persoenlich").length;
  const aktivModell = bausteine.filter((b) => b.aktiv && b.ebene === "modell").length;

  const gedaechtnisse = gedaechtnisseFuer(sprache);
  const zugriffsMatrix = zugriffsMatrixFuer(sprache);
  const gInfo = gedaechtnisse.find((g) => g.id === gewaehltG) ?? gedaechtnisse[0];
  const thema = themen.find((t) => t.id === gewaehltThemaId) ?? themen[0];
  const fuehrung = thema ? berechneFuehrungsGrad(thema, sprache) : null;

  return (
    <div className="cw-stapel">
      {/* Proaktiver Trigger + Reflector-Status */}
      <div className="cw-banner-zeile">
        <div className="cw-banner cw-banner-warn">
          <div>
            {sprache === "en" ? (
              <>
                <strong>Proactive Cortex Trigger:</strong> <code>herleitung-fluss</code> had{" "}
                <strong>3 blockers</strong> in the last 7 days (Optics &amp; Calculus III).
                <div className="cw-klein cw-muted">
                  Instead of blindly appending rules: a short personal comprehension test (60 sec) calibrates your derivation style.
                </div>
              </>
            ) : (
              <>
                <strong>Proaktiver Cortex-Trigger:</strong> Bei <code>herleitung-fluss</code> gab es in den letzten 7 Tagen{" "}
                <strong>3× Hänger</strong> (Optik &amp; Analysis III).
                <div className="cw-klein cw-muted">
                  Statt blind Regeln anzuhängen: kurzer persönlicher Verständnistest (60 Sek.) kalibriert deinen Herleitungs-Stil.
                </div>
              </>
            )}
          </div>
          <div className="cw-aktionen">
            <button type="button" className="cw-knopf cw-knopf-primaer" onClick={onStartIndividuellAb}>
              {uebersetze(sprache, "Persönlichen Verständnistest öffnen →", "Open personal comprehension test →")}
            </button>
            {onStartAdminAb && (
              <button type="button" className="cw-knopf" onClick={onStartAdminAb}>
                {uebersetze(sprache, "Admin-Verständnistest öffnen", "Open Admin comprehension test")}
              </button>
            )}
          </div>
        </div>

        <div className="cw-banner">
          <div>
            {sprache === "en" ? (
              <>
                <strong>Reflector &amp; Curator:</strong> {offeneDiffs} open delta proposals awaiting your approval.
                <div className="cw-klein cw-muted">
                  No silent overwrites to Gold Core — every new or refined block goes through diff &amp; log.
                </div>
              </>
            ) : (
              <>
                <strong>Reflector &amp; Curator:</strong> {offeneDiffs} offene Delta-Vorschläge warten auf dein OK.
                <div className="cw-klein cw-muted">
                  Keine stillen Überschreibungen am Gold-Kern — jeder neue oder geschärfte Baustein läuft über Diff &amp; Verlauf.
                </div>
              </>
            )}
          </div>
          <button type="button" className="cw-knopf" onClick={onOeffneReflector}>
            {uebersetze(sprache, "Diffs ansehen", "View diffs")} ({offeneDiffs})
          </button>
        </div>
      </div>

      {/* Anklickbare Architektur-Karte (exakt das 4-Spalten-Systembild) */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>
              {uebersetze(
                sprache,
                "Wie der Cortex als System arbeitet (anklickbare Architektur-Karte)",
                "How Cortex works as a system (clickable architecture map)",
              )}
            </h3>
            <p className="cw-klein cw-muted">
              {sprache === "en" ? (
                <>
                  At a glance: <strong>Code collects a lean package from 6 memories</strong> →{" "}
                  <strong>Tutor explains</strong> → <strong>Background Reflector &amp; Curator propose small delta updates</strong> →{" "}
                  <strong>you approve</strong>. Click any block to open its section.
                </>
              ) : (
                <>
                  Auf einen Blick: <strong>Code sammelt aus 6 Gedächtnissen ein schlankes Paket</strong> →{" "}
                  <strong>Tutor erklärt</strong> → <strong>Hintergrund-Reflector &amp; Curator schlagen kleine Delta-Updates vor</strong> →{" "}
                  <strong>du bestätigst</strong>. Klick auf jeden Block öffnet den passenden Bereich.
                </>
              )}
            </p>
          </div>
        </div>

        <svg
          className="cw-arch-svg"
          viewBox="0 0 980 286"
          role="img"
          aria-label={uebersetze(
            sprache,
            "Architektur-Karte: 6 Gedächtnisse, Rust-Cortex-Assembler, Lernstunde und Hintergrund-Pflege",
            "Architecture map: 6 memories, Rust Cortex Assembler, study session, and background maintenance",
          )}
        >
          <defs>
            <marker id="cw-arch-pfeil" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--muted)" />
            </marker>
          </defs>

          {/* Spalte 1: 6 Gedächtnisse */}
          <rect x="8" y="12" width="268" height="238" rx="4" fill="var(--paper)" stroke="var(--rule-stark)" strokeWidth="1.2" />
          <text x="22" y="34" fontSize="11" fontWeight="700" fill="var(--muted)" letterSpacing="0.04em">
            {uebersetze(sprache, "6 GEDÄCHTNISSE (REPO / VAULT / LOGS)", "6 MEMORIES (REPO / VAULT / LOGS)")}
          </text>

          <g className="cw-svg-klick" onClick={() => onOeffnePlaybookEbene("gold")}>
            <rect x="20" y="48" width="118" height="54" rx="4" fill="var(--sheet)" stroke="var(--x1)" strokeWidth="1.3" />
            <text x="30" y="70" fontSize="12" fontWeight="700" fill="var(--ink)">
              {uebersetze(sprache, "G1 Gold-Kern", "G1 Gold Core")}
            </text>
            <text x="30" y="88" fontSize="10.5" fill="var(--muted)">
              {aktivGold} {uebersetze(sprache, "fest · Repo", "locked · Repo")}
            </text>
          </g>

          <g className="cw-svg-klick" onClick={onOeffneVorlagen}>
            <rect x="146" y="48" width="118" height="54" rx="4" fill="var(--sheet)" stroke="var(--x1)" strokeWidth="1.3" />
            <text x="156" y="70" fontSize="12" fontWeight="700" fill="var(--ink)">
              {uebersetze(sprache, "G2 Vorlagen", "G2 Templates")}
            </text>
            <text x="156" y="88" fontSize="10.5" fill="var(--muted)">
              {katalog.length}+ {uebersetze(sprache, "Typen → Top 3", "types → Top 3")}
            </text>
          </g>

          <g className="cw-svg-klick" onClick={() => onOeffnePlaybookEbene("persoenlich")}>
            <rect x="20" y="112" width="118" height="54" rx="4" fill="var(--sheet)" stroke="var(--ok)" strokeWidth="1.3" />
            <text x="30" y="134" fontSize="12" fontWeight="700" fill="var(--ink)">G3 Global</text>
            <text x="30" y="152" fontSize="10.5" fill="var(--muted)">{aktivPers}/15 · Vault</text>
          </g>

          <g className="cw-svg-klick" onClick={() => onOeffnePlaybookEbene("fach")}>
            <rect x="146" y="112" width="118" height="54" rx="4" fill="var(--sheet)" stroke="var(--ok)" strokeWidth="1.3" />
            <text x="156" y="134" fontSize="12" fontWeight="700" fill="var(--ink)">
              {uebersetze(sprache, "G4 Fach", "G4 Subject")}
            </text>
            <text x="156" y="152" fontSize="10.5" fill="var(--muted)">
              {aktivFach} {uebersetze(sprache, "Regeln · Vault", "rules · Vault")}
            </text>
          </g>

          <g className="cw-svg-klick" onClick={() => setGewaehltG("G5")}>
            <rect x="20" y="176" width="118" height="58" rx="4" fill="var(--sheet)" stroke="var(--rule-stark)" strokeWidth="1.2" />
            <text x="30" y="196" fontSize="12" fontWeight="700" fill="var(--ink)">
              {uebersetze(sprache, "G5 Stand", "G5 State")}
            </text>
            <text x="30" y="212" fontSize="10" fill="var(--muted)">
              {uebersetze(sprache, "Lang-/Kurzzeit", "Long/short-term")}
            </text>
            <text x="30" y="226" fontSize="10" fill="var(--muted)">cortex_frage</text>
          </g>

          <g className="cw-svg-klick" onClick={onOeffneReflector}>
            <rect x="146" y="176" width="118" height="58" rx="4" fill="var(--sheet)" stroke="var(--due)" strokeWidth="1.3" />
            <text x="156" y="196" fontSize="12" fontWeight="700" fill="var(--due)">
              {uebersetze(sprache, "G6 Pflege", "G6 Curator")}
            </text>
            <text x="156" y="212" fontSize="10" fill="var(--muted)">
              {offeneDiffs} {uebersetze(sprache, "offene Diffs", "open diffs")}
            </text>
            <text x="156" y="226" fontSize="10" fill="var(--muted)">
              {uebersetze(sprache, "0 Token im Chat", "0 chat tokens")}
            </text>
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
              {uebersetze(sprache, "CODE VOR KI (RUST-KERN)", "CODE BEFORE AI (RUST CORE)")}
            </text>
            <rect x="322" y="48" width="182" height="186" rx="4" fill="var(--sheet)" stroke="var(--rule)" strokeWidth="1.1" />
            <text x="334" y="72" fontSize="13" fontWeight="700" fill="var(--ink)">
              {uebersetze(sprache, "Cortex-Assembler", "Cortex Assembler")}
            </text>
            <text x="334" y="96" fontSize="11" fill="var(--muted)">
              {uebersetze(sprache, "• Filtert nach Fach & Modus", "• Filters by subject & mode")}
            </text>
            <text x="334" y="114" fontSize="11" fill="var(--muted)">
              {uebersetze(sprache, "• Top-3-Vorlagen-Router", "• Top-3 template router")}
            </text>
            <text x="334" y="132" fontSize="11" fill="var(--muted)">
              {uebersetze(sprache, "• Sweller Führungs-Grad", "• Sweller guidance level")}
            </text>
            <text x="334" y="150" fontSize="11" fill="var(--muted)">
              {uebersetze(sprache, "• 5-Fragen-Checkliste", "• 5-question checklist")}
            </text>
            <text x="334" y="168" fontSize="11" fill="var(--muted)">
              {uebersetze(sprache, "• Kürzen / Streichen", "• Trim / Skip")}
            </text>
            <rect x="334" y="192" width="158" height="26" rx="3" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1" />
            <text x="413" y="209" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--accent)">
              {uebersetze(sprache, "Paket < 3.000 Token", "Package < 3,000 tokens")}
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
            {uebersetze(sprache, "LERNSTUNDE (GENERATOR)", "STUDY SESSION (GENERATOR)")}
          </text>

          <g className="cw-svg-klick" onClick={() => thema && onOeffneAssemblerFuer(thema.id)}>
            <rect x="560" y="48" width="162" height="84" rx="4" fill="var(--sheet)" stroke="var(--rule)" strokeWidth="1.1" />
            <text x="572" y="72" fontSize="12.5" fontWeight="700" fill="var(--ink)">Tutor (Generator)</text>
            <text x="572" y="92" fontSize="10.5" fill="var(--muted)">
              {uebersetze(sprache, "Denkt 5 Fragen durch,", "Thinks through 5 questions,")}
            </text>
            <text x="572" y="108" fontSize="10.5" fill="var(--muted)">
              {uebersetze(sprache, "baut Kachel & Drehbuch", "builds tile & script")}
            </text>
          </g>

          <g className="cw-svg-klick" onClick={onStartAdminAb ?? onStartIndividuellAb}>
            <rect x="560" y="144" width="162" height="90" rx="4" fill="var(--sheet)" stroke="var(--ok)" strokeWidth="1.2" />
            <text x="572" y="168" fontSize="12.5" fontWeight="700" fill="var(--ink)">Feedback &amp; A/B</text>
            <text x="572" y="188" fontSize="10.5" fill="var(--muted)">
              {uebersetze(sprache, "Abschluss-Rating, Hänger,", "Closing rating, blockers,")}
            </text>
            <text x="572" y="204" fontSize="10.5" fill="var(--muted)">
              {uebersetze(sprache, "Admin- & Nutzer-A/B", "Admin & User A/B")}
            </text>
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
            {uebersetze(sprache, "HINTERGRUND-PFLEGE (ACE)", "BACKGROUND CARE (ACE)")}
          </text>

          <g className="cw-svg-klick" onClick={onOeffneReflector}>
            <rect x="778" y="48" width="182" height="86" rx="4" fill="var(--sheet)" stroke="var(--due)" strokeWidth="1.2" />
            <text x="790" y="70" fontSize="12" fontWeight="700" fill="var(--due)">
              {uebersetze(sprache, "Reflector (Hintergrund-KI)", "Reflector (background AI)")}
            </text>
            <text x="790" y="90" fontSize="10.5" fill="var(--muted)">
              {uebersetze(sprache, "Liest Logs, Hänger & Feedback", "Reads logs, blockers & feedback")}
            </text>
            <text x="790" y="106" fontSize="10.5" fill="var(--muted)">
              {uebersetze(sprache, "→ diagnostiziert Ursache", "→ diagnoses root cause")}
            </text>
          </g>

          <g className="cw-svg-klick" onClick={onOeffneReflector}>
            <rect x="778" y="144" width="182" height="90" rx="4" fill="var(--sheet)" stroke="var(--rule-stark)" strokeWidth="1.2" />
            <text x="790" y="166" fontSize="12" fontWeight="700" fill="var(--ink)">Curator (Delta-Diff)</text>
            <text x="790" y="186" fontSize="10.5" fill="var(--muted)">G3/G4 auto (+ Undo),</text>
            <text x="790" y="202" fontSize="10.5" fill="var(--muted)">
              {uebersetze(sprache, "prüft Budget & G1-Schutz", "checks budget & G1 guard")}
            </text>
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
            {uebersetze(
              sprache,
              "Delta-Rückfluss in G3 / G4 (Auto + Undo) · G1/G2 nur nach OK (Pfeile anklickbar)",
              "Delta feedback into G3 / G4 (Auto + Undo) · G1/G2 only with approval (arrows clickable)",
            )}
          </text>
        </svg>
        {gewaehltPfeil && PFEIL_INFOS[gewaehltPfeil] && (
          <div className="cw-subkarte cw-subkarte-fokus">
            <div className="cw-zeile-abstand">
              <span className="cw-klein">
                {uebersetze(sprache, PFEIL_INFOS[gewaehltPfeil].de, PFEIL_INFOS[gewaehltPfeil].en)}
              </span>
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
            <h3>
              {uebersetze(
                sprache,
                "Wie der Cortex kategorisiert (Live-Bestand je Kategorie)",
                "How Cortex categorizes (live inventory per category)",
              )}
            </h3>
            <p className="cw-klein cw-muted">
              {uebersetze(
                sprache,
                "Jeder Baustein und jede Vorlage sitzt in genau einer Kategorie — Klick springt direkt in die gefilterte Ansicht.",
                "Every block and template lives in exactly one category — click to jump straight to the filtered view.",
              )}
            </p>
          </div>
        </div>

        <div className="cw-spalten-2">
          <div className="cw-subkarte">
            <h4>{uebersetze(sprache, "Playbook-Kategorien (Delta-Bausteine)", "Playbook categories (delta blocks)")}</h4>
            <div className="cw-kat-grid">
              <button type="button" className="cw-kat-chip" onClick={() => onOeffnePlaybookEbene("gold")}>
                <div className="cw-zeile-abstand">
                  <strong>{uebersetze(sprache, "G1 Gold-Kern (fest)", "G1 Gold Core (locked)")}</strong>
                  <span className="cw-pille cw-pille-info">
                    {aktivGold} {uebersetze(sprache, "aktiv", "active")}
                  </span>
                </div>
                <span className="cw-klein cw-muted">App-Release</span>
              </button>
              <button type="button" className="cw-kat-chip" onClick={() => onOeffnePlaybookEbene("modus")}>
                <div className="cw-zeile-abstand">
                  <strong>{uebersetze(sprache, "Modus-Bausteine", "Mode blocks")}</strong>
                  <span className="cw-pille cw-pille-info">
                    {aktivModus} {uebersetze(sprache, "aktiv", "active")}
                  </span>
                </div>
                <span className="cw-klein cw-muted">
                  {uebersetze(sprache, "Lektion/Übung/VO", "Lesson/Exercise/Lecture")}
                </span>
              </button>
              <button type="button" className="cw-kat-chip" onClick={() => onOeffnePlaybookEbene("fach")}>
                <div className="cw-zeile-abstand">
                  <strong>{uebersetze(sprache, "G4 Fach-Cortex", "G4 Subject Cortex")}</strong>
                  <span className="cw-pille cw-pille-info">
                    {aktivFach} {uebersetze(sprache, "aktiv", "active")}
                  </span>
                </div>
                <span className="cw-klein cw-muted">{uebersetze(sprache, "Optik · Ana3 · QM", "Optics · Calc3 · QM")}</span>
              </button>
              <button type="button" className="cw-kat-chip" onClick={() => onOeffnePlaybookEbene("persoenlich")}>
                <div className="cw-zeile-abstand">
                  <strong>{uebersetze(sprache, "G3 Persönlicher Stil", "G3 Personal Style")}</strong>
                  <span className="cw-pille cw-pille-ok">
                    {aktivPers} {uebersetze(sprache, "aktiv", "active")}
                  </span>
                </div>
                <span className="cw-klein cw-muted">global · Vault</span>
              </button>
              <button type="button" className="cw-kat-chip" onClick={() => onOeffnePlaybookEbene("modell")}>
                <div className="cw-zeile-abstand">
                  <strong>{uebersetze(sprache, "G3 Modell-Zusatz", "G3 Model addendum")}</strong>
                  <span className="cw-pille cw-pille-info">
                    {aktivModell} {uebersetze(sprache, "aktiv", "active")}
                  </span>
                </div>
                <span className="cw-klein cw-muted">Claude · Gemini</span>
              </button>
            </div>
          </div>

          <div className="cw-subkarte">
            <h4>
              {sprache === "en"
                ? `Tile templates by cognitive function (${katalog.length} base patterns)`
                : `Kachel-Vorlagen nach kognitiver Funktion (${katalog.length} Grundmuster)`}
            </h4>
            <div className="cw-kat-grid">
              {VORLAGE_GRUPPEN.map((gruppe) => {
                const anzahl = katalog.filter((v) => v.gruppe === gruppe).length;
                return (
                  <button key={gruppe} type="button" className="cw-kat-chip" onClick={onOeffneVorlagen}>
                    <div className="cw-zeile-abstand">
                      <strong>{gruppe}</strong>
                      <span className="cw-pille cw-pille-ok">
                        {anzahl} {uebersetze(sprache, "Typen", "types")}
                      </span>
                    </div>
                    <span className="cw-klein cw-muted">
                      {uebersetze(sprache, "Top-3-Code-Router fähig", "Top-3 code router ready")}
                    </span>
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
            <h3>{uebersetze(sprache, "Die 6 Gedächtnisse im Detail (G1–G6)", "The 6 Memories in Detail (G1–G6)")}</h3>
            <p className="cw-klein cw-muted">
              {uebersetze(
                sprache,
                "Klick auf eine Kachel zeigt Speicherort, Update-Verhalten, CX-Bezug und echte Beispiele.",
                "Click a tile to see storage location, update behavior, CX link, and real examples.",
              )}
            </p>
          </div>
        </div>

        <div className="cw-g-grid">
          {gedaechtnisse.map((g) => (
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
            <strong>{uebersetze(sprache, "Kurz gesagt (Alltag):", "In short (daily use):")}</strong> {gInfo.alltagKurz}
          </p>
          <p className="cw-klein cw-muted">
            <strong>{uebersetze(sprache, "Wo trainiere / ändere ich das?", "Where do I train / edit this?")}</strong>{" "}
            {gInfo.woTrainieren}
          </p>
          <div className="cw-aktionen">
            {gInfo.id === "G1" && onStartAdminAbBereich && (
              <>
                <button
                  type="button"
                  className="cw-knopf cw-knopf-primaer"
                  onClick={() => onStartAdminAbBereich("regie")}
                >
                  {uebersetze(sprache, "Im Admin-Verständnistest: Wann / Wo / Wie prüfen →", "In Admin comprehension test: Test When / Where / How →")}
                </button>
                <button
                  type="button"
                  className="cw-knopf"
                  onClick={() => onStartAdminAbBereich("minilektion")}
                >
                  {uebersetze(sprache, "Minilektionen (G1+G2) prüfen →", "Test mini-lessons (G1+G2) →")}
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
                    {uebersetze(sprache, "Im Admin-Verständnistest: Einzel-Kacheln prüfen →", "In Admin comprehension test: Test single tiles →")}
                  </button>
                )}
                <button type="button" className="cw-knopf" onClick={onOeffneVorlagen}>
                  {uebersetze(sprache, "Vorlagen-Katalog ansehen →", "View template catalog →")}
                </button>
              </>
            )}
            {gInfo.id === "G3" && (
              <button type="button" className="cw-knopf cw-knopf-primaer" onClick={onStartIndividuellAb}>
                {uebersetze(sprache, "Persönlichen Verständnistest (Dein Stil) öffnen →", "Open personal comprehension test (Your style) →")}
              </button>
            )}
            {gInfo.id === "G4" && (
              <button type="button" className="cw-knopf" onClick={() => onOeffnePlaybookEbene("fach")}>
                {uebersetze(sprache, "Fach-Regeln im Playbook ansehen →", "View subject rules in Playbook →")}
              </button>
            )}
            {gInfo.id === "G5" && thema && (
              <button type="button" className="cw-knopf" onClick={() => onOeffneAssemblerFuer(thema.id)}>
                {uebersetze(sprache, "Aktuellen Stand im Live-Assembler prüfen →", "Inspect current state in Live Assembler →")}
              </button>
            )}
            {gInfo.id === "G6" && (
              <button type="button" className="cw-knopf" onClick={onOeffneReflector}>
                {uebersetze(sprache, "Curator-Diffs & Verlauf öffnen →", "Open Curator diffs & log →")}
              </button>
            )}
          </div>
          <p className="cw-klein">{gInfo.beschreibung}</p>
          <div className="cw-klein cw-muted">
            <strong>{uebersetze(sprache, "Budget / Schutz:", "Budget / Guard:")}</strong> {gInfo.budgetHinweis}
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
              <h3>
                {uebersetze(sprache, "Fächer & aktueller Themen-Stand (G4 + G5)", "Subjects & current topic state (G4 + G5)")}
              </h3>
              <p className="cw-klein cw-muted">
                {uebersetze(
                  sprache,
                  "Langzeit-Stand, 7-Tage-Kurzzeit-Check, Hänger und daraus berechneter Sweller-Führungsgrad.",
                  "Long-term mastery, 7-day short-term check, blockers, and resulting Sweller guidance level.",
                )}
              </p>
            </div>
            <button type="button" className="cw-knopf cw-knopf-primaer" onClick={() => onOeffneAssemblerFuer(thema.id)}>
              {uebersetze(sprache, "Im Live-Assembler prüfen →", "Inspect in Live Assembler →")}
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
              <span><strong>{uebersetze(sprache, "Skriptum:", "Notes:")}</strong> {thema.hauptskript}</span>
              <span><strong>{uebersetze(sprache, "Altprüfungen:", "Past exams:")}</strong> {thema.altpruefungenText}</span>
              <span><strong>{uebersetze(sprache, "Hilfsmittel:", "Allowed aids:")}</strong> {thema.hilfsmittel}</span>
            </div>

            <div className="cw-fuehrung-box">
              <strong>
                {uebersetze(sprache, "Sweller-Führungsgrad (Auto):", "Sweller guidance level (Auto):")} {fuehrung.titel}
              </strong>
              <span className="cw-klein">{fuehrung.begruendung}</span>
            </div>

            <div className="cw-spalten-3">
              <div className="cw-subkarte">
                <h4>{uebersetze(sprache, "Sitzt sicher (Langzeit)", "Solid (long-term)")}</h4>
                <ul className="cw-liste cw-liste-ok">
                  {thema.langzeit.sitzt.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="cw-subkarte">
                <h4>{uebersetze(sprache, "Fehlt / nachfragen", "Missing / review")}</h4>
                <ul className="cw-liste cw-liste-warn">
                  {thema.langzeit.fehlt.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </div>
              <div className="cw-subkarte">
                <h4>{uebersetze(sprache, "Kürzen / Streichen", "Trim / Skip")}</h4>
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
            <h3>
              {uebersetze(sprache, "Wer darf was fragen & ändern? (Zugriffs-Matrix)", "Who can read & modify what? (Access matrix)")}
            </h3>
            <p className="cw-klein cw-muted">
              {uebersetze(
                sprache,
                "Klare Rollentrennung zwischen Rust-Assembler, Tutor-KI, Reflector/Curator und dir.",
                "Clear role separation between Rust Assembler, Tutor AI, Reflector/Curator, and you.",
              )}
            </p>
          </div>
        </div>
        <div className="cw-tabelle-wrap">
          <table className="cw-tabelle">
            <thead>
              <tr>
                <th>{uebersetze(sprache, "Akteur", "Actor")}</th>
                <th>G1 Gold</th>
                <th>{uebersetze(sprache, "G2 Vorlagen", "G2 Templates")}</th>
                <th>G3 Global</th>
                <th>{uebersetze(sprache, "G4 Fach", "G4 Subject")}</th>
                <th>{uebersetze(sprache, "G5 Stand", "G5 State")}</th>
                <th>{uebersetze(sprache, "G6 Pflege", "G6 Curator")}</th>
              </tr>
            </thead>
            <tbody>
              {zugriffsMatrix.map((z) => (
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
