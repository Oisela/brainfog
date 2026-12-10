import { useState } from "react";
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

const UPDATE_LABEL: Record<GedaechtnisInfo["updateVerhalten"], { text: string; klasse: string }> = {
  app_release: { text: "App-Release (Repo)", klasse: "cw-pille-info" },
  vault_bleibt: { text: "Vault (überlebt Updates)", klasse: "cw-pille-ok" },
  logs_gerechnet: { text: "Aus Logs gerechnet", klasse: "cw-pille-neutral" },
};

export function UebersichtTab({
  bausteine,
  katalog,
  themen,
  offeneDiffs,
  onStartIndividuellAb,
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
  onOeffneAssemblerFuer: (themaId: string) => void;
  onOeffneReflector: () => void;
  onOeffnePlaybookEbene: (ebene: Ebene | "alle") => void;
  onOeffneVorlagen: () => void;
}) {
  const [aktivG, setAktivG] = useState<GedaechtnisInfo["id"]>("G1");
  const [aktivThema, setAktivThema] = useState<string>(themen[0]?.id ?? "");

  const gewaehltG = GEDAECHTNISSE.find((g) => g.id === aktivG) ?? GEDAECHTNISSE[0];
  const thema = themen.find((t) => t.id === aktivThema) ?? themen[0];
  const fuehrung = berechneFuehrungsGrad(thema);

  const zaehleEbene = (ebene: Ebene) => bausteine.filter((b) => b.aktiv && b.ebene === ebene).length;
  const gruppenZahlen = Array.from(
    katalog.reduce((m, v) => m.set(v.gruppe, (m.get(v.gruppe) ?? 0) + 1), new Map<string, number>()),
  );

  return (
    <div className="cw-stapel">
      {/* Proaktive Hinweise (Cortex-Trigger + offene Diffs) */}
      <div className="cw-banner-zeile">
        <div className="cw-banner cw-banner-warn">
          <div>
            <strong>Proaktiver Cortex-Trigger:</strong> Bei <code>herleitung-fluss</code> gab es in den letzten 7 Tagen{" "}
            <strong>3× Hänger</strong> (Optik &amp; Analysis III).
            <div className="cw-klein cw-muted">
              Statt blind Regeln anzuhängen: kurzes individuelles A/B-Training (60 Sek.) kalibriert deinen Herleitungs-Stil.
            </div>
          </div>
          <button type="button" className="cw-knopf cw-knopf-primaer" onClick={onStartIndividuellAb}>
            Individuelles A/B starten
          </button>
        </div>

        {offeneDiffs > 0 && (
          <div className="cw-banner">
            <div>
              <strong>Reflector &amp; Curator:</strong> {offeneDiffs} offene Delta-Vorschläge warten auf dein OK.
              <div className="cw-klein cw-muted">
                Keine stillen Überschreibungen — jeder neue oder geschärfte Baustein läuft über Diff &amp; Verlauf.
              </div>
            </div>
            <button type="button" className="cw-knopf" onClick={onOeffneReflector}>
              Diffs ansehen ({offeneDiffs})
            </button>
          </div>
        )}
      </div>

      {/* Interaktive grafische Architektur-Flusskarte */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Wie der Cortex als System arbeitet (anklickbare Architektur-Karte)</h3>
            <p className="cw-klein cw-muted">
              Auf einen Blick: <strong>Code sammelt</strong> aus 6 Gedächtnissen ein schlankes Paket →{" "}
              <strong>Tutor erklärt</strong> → <strong>Hintergrund-Reflector &amp; Curator</strong> schlagen kleine
              Delta-Updates vor → <strong>du bestätigst</strong>. Klick auf jeden Block öffnet den Bereich.
            </p>
          </div>
        </div>

        <svg className="cw-arch-svg" viewBox="0 0 920 230" role="img" aria-label="Cortex System-Architektur">
          <defs>
            <marker id="cw-pfeil" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent)" />
            </marker>
            <marker id="cw-pfeil-muted" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--muted)" />
            </marker>
          </defs>

          {/* Zonen-Rahmen */}
          <rect x="8" y="8" width="236" height="214" rx="10" fill="var(--paper)" stroke="var(--rule)" strokeDasharray="4 3" />
          <text x="18" y="25" fontSize="10.5" fontWeight="600" fill="var(--muted)">6 GEDÄCHTNISSE (REPO / VAULT / LOGS)</text>

          <rect x="266" y="8" width="190" height="214" rx="10" fill="var(--accent-soft)" stroke="var(--accent)" />
          <text x="278" y="25" fontSize="10.5" fontWeight="600" fill="var(--accent)">CODE VOR KI (RUST-KERN)</text>

          <rect x="478" y="8" width="186" height="214" rx="10" fill="var(--paper)" stroke="var(--rule)" />
          <text x="490" y="25" fontSize="10.5" fontWeight="600" fill="var(--muted)">LERNSTUNDE (GENERATOR)</text>

          <rect x="686" y="8" width="226" height="214" rx="10" fill="var(--paper)" stroke="var(--due)" strokeDasharray="4 3" />
          <text x="698" y="25" fontSize="10.5" fontWeight="600" fill="var(--due)">HINTERGRUND-PFLEGE (ACE)</text>

          {/* Linke Boxen (Gedächtnisse) */}
          <g className="cw-svg-klick" onClick={() => { setAktivG("G1"); onOeffnePlaybookEbene("gold"); }}>
            <rect x="18" y="36" width="104" height="50" rx="7" fill="var(--sheet)" stroke="var(--x1)" />
            <text x="26" y="53" fontSize="10.5" fontWeight="700" fill="var(--x1)">G1 Gold-Kern</text>
            <text x="26" y="68" fontSize="9" fill="var(--muted)">{zaehleEbene("gold")} fest · Repo</text>
          </g>
          <g className="cw-svg-klick" onClick={onOeffneVorlagen}>
            <rect x="130" y="36" width="104" height="50" rx="7" fill="var(--sheet)" stroke="var(--x1)" />
            <text x="138" y="53" fontSize="10.5" fontWeight="700" fill="var(--x1)">G2 Vorlagen</text>
            <text x="138" y="68" fontSize="9" fill="var(--muted)">{katalog.length} Typen → Top 3</text>
          </g>
          <g className="cw-svg-klick" onClick={() => { setAktivG("G3"); onOeffnePlaybookEbene("persoenlich"); }}>
            <rect x="18" y="96" width="104" height="50" rx="7" fill="var(--sheet)" stroke="var(--ok)" />
            <text x="26" y="113" fontSize="10.5" fontWeight="700" fill="var(--ok)">G3 Global</text>
            <text x="26" y="128" fontSize="9" fill="var(--muted)">{zaehleEbene("persoenlich")}/15 · Vault</text>
          </g>
          <g className="cw-svg-klick" onClick={() => { setAktivG("G4"); onOeffnePlaybookEbene("fach"); }}>
            <rect x="130" y="96" width="104" height="50" rx="7" fill="var(--sheet)" stroke="var(--ok)" />
            <text x="138" y="113" fontSize="10.5" fontWeight="700" fill="var(--ok)">G4 Fach</text>
            <text x="138" y="128" fontSize="9" fill="var(--muted)">{zaehleEbene("fach")} Regeln · Vault</text>
          </g>
          <g className="cw-svg-klick" onClick={() => setAktivG("G5")}>
            <rect x="18" y="156" width="104" height="54" rx="7" fill="var(--sheet)" stroke="var(--x2)" />
            <text x="26" y="173" fontSize="10.5" fontWeight="700" fill="var(--x2)">G5 Stand</text>
            <text x="26" y="188" fontSize="9" fill="var(--muted)">Lang-/Kurzzeit</text>
            <text x="26" y="200" fontSize="8.5" fill="var(--muted)">cortex_frage</text>
          </g>
          <g className="cw-svg-klick" onClick={onOeffneReflector}>
            <rect x="130" y="156" width="104" height="54" rx="7" fill="var(--sheet)" stroke="var(--due)" />
            <text x="138" y="173" fontSize="10.5" fontWeight="700" fill="var(--due)">G6 Pflege</text>
            <text x="138" y="188" fontSize="9" fill="var(--muted)">{offeneDiffs} offene Diffs</text>
            <text x="138" y="200" fontSize="8.5" fill="var(--muted)">0 Token im Chat</text>
          </g>

          {/* Mitte: Cortex-Assembler */}
          <g className="cw-svg-klick" onClick={() => onOeffneAssemblerFuer(thema.id)}>
            <rect x="278" y="48" width="166" height="148" rx="9" fill="var(--sheet)" stroke="var(--accent)" strokeWidth="2" />
            <text x="292" y="72" fontSize="12" fontWeight="700" fill="var(--ink)">Cortex-Assembler</text>
            <text x="292" y="90" fontSize="9.5" fill="var(--muted)">• Filtert nach Fach &amp; Modus</text>
            <text x="292" y="106" fontSize="9.5" fill="var(--muted)">• Top-3-Vorlagen-Router</text>
            <text x="292" y="122" fontSize="9.5" fill="var(--muted)">• Sweller Führungs-Grad</text>
            <text x="292" y="138" fontSize="9.5" fill="var(--muted)">• 5-Fragen-Checkliste</text>
            <text x="292" y="154" fontSize="9.5" fill="var(--muted)">• Kürzen / Streichen</text>
            <rect x="292" y="166" width="138" height="20" rx="5" fill="var(--accent-soft)" />
            <text x="302" y="180" fontSize="9.5" fontWeight="600" fill="var(--accent)">Paket &lt; 3.000 Token</text>
          </g>

          {/* Tutor (Generator) */}
          <g className="cw-svg-klick" onClick={() => onOeffneAssemblerFuer(thema.id)}>
            <rect x="490" y="48" width="162" height="72" rx="9" fill="var(--sheet)" stroke="var(--ink)" strokeWidth="1.5" />
            <text x="504" y="70" fontSize="12" fontWeight="700" fill="var(--ink)">Tutor (Generator)</text>
            <text x="504" y="88" fontSize="9.5" fill="var(--muted)">Denkt 5 Fragen durch,</text>
            <text x="504" y="103" fontSize="9.5" fill="var(--muted)">baut Kachel &amp; Drehbuch</text>
          </g>
          <g className="cw-svg-klick" onClick={onStartIndividuellAb}>
            <rect x="490" y="134" width="162" height="62" rx="9" fill="var(--sheet)" stroke="var(--ok)" />
            <text x="504" y="155" fontSize="11" fontWeight="700" fill="var(--ok)">Feedback &amp; A/B</text>
            <text x="504" y="172" fontSize="9" fill="var(--muted)">Abschluss-Rating, Hänger,</text>
            <text x="504" y="185" fontSize="9" fill="var(--muted)">Admin- &amp; Nutzer-A/B</text>
          </g>

          {/* Reflector & Curator */}
          <g className="cw-svg-klick" onClick={onOeffneReflector}>
            <rect x="698" y="48" width="202" height="64" rx="9" fill="var(--sheet)" stroke="var(--due)" />
            <text x="710" y="69" fontSize="11.5" fontWeight="700" fill="var(--due)">Reflector (Hintergrund-KI)</text>
            <text x="710" y="86" fontSize="9.2" fill="var(--muted)">Liest Logs, Hänger &amp; Feedback →</text>
            <text x="710" y="100" fontSize="9.2" fill="var(--muted)">diagnostiziert konkrete Ursache</text>
          </g>
          <g className="cw-svg-klick" onClick={onOeffneReflector}>
            <rect x="698" y="128" width="202" height="68" rx="9" fill="var(--sheet)" stroke="var(--accent)" />
            <text x="710" y="149" fontSize="11.5" fontWeight="700" fill="var(--accent)">Curator (Delta-Diff)</text>
            <text x="710" y="166" fontSize="9.2" fill="var(--muted)">Erzeugt kleines Delta (+ / ~ / ↑),</text>
            <text x="710" y="180" fontSize="9.2" fill="var(--muted)">prüft Budget &amp; Kern-Schutz → OK</text>
          </g>

          {/* Pfeile */}
          <line x1="244" y1="115" x2="274" y2="115" stroke="var(--accent)" strokeWidth="2" markerEnd="url(#cw-pfeil)" />
          <line x1="444" y1="84" x2="486" y2="84" stroke="var(--accent)" strokeWidth="2" markerEnd="url(#cw-pfeil)" />
          <line x1="571" y1="120" x2="571" y2="132" stroke="var(--muted)" strokeWidth="1.6" markerEnd="url(#cw-pfeil-muted)" />
          <path d="M 652 162 L 674 162 L 674 80 L 694 80" fill="none" stroke="var(--accent)" strokeWidth="1.8" markerEnd="url(#cw-pfeil)" />
          <line x1="798" y1="112" x2="798" y2="124" stroke="var(--accent)" strokeWidth="1.8" markerEnd="url(#cw-pfeil)" />
          <path d="M 798 196 L 798 214 L 182 214 L 182 211" fill="none" stroke="var(--muted)" strokeWidth="1.4" strokeDasharray="4 3" markerEnd="url(#cw-pfeil-muted)" />
        </svg>
      </section>

      {/* Kategorien-Übersicht: Wie der Cortex kategorisiert */}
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
              {(
                [
                  ["gold", "G1 Gold-Kern (fest)", zaehleEbene("gold"), "App-Release"],
                  ["modus", "Modus-Bausteine", zaehleEbene("modus"), "Lektion/Übung/VO"],
                  ["fach", "G4 Fach-Cortex", zaehleEbene("fach"), "Optik · Ana3 · QM"],
                  ["persoenlich", "G3 Persönlicher Stil", zaehleEbene("persoenlich"), "global · Vault"],
                  ["modell", "G3 Modell-Zusatz", zaehleEbene("modell"), "Claude · Gemini"],
                ] as const
              ).map(([eb, name, zahl, hinweis]) => (
                <button
                  key={eb}
                  type="button"
                  className="cw-kat-chip"
                  onClick={() => onOeffnePlaybookEbene(eb)}
                >
                  <div className="cw-zeile-abstand">
                    <strong>{name}</strong>
                    <span className="cw-pille cw-pille-info">{zahl} aktiv</span>
                  </div>
                  <span className="cw-klein cw-muted">{hinweis}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="cw-subkarte">
            <h4>Kachel-Vorlagen nach kognitiver Funktion ({katalog.length} Grundmuster)</h4>
            <div className="cw-kat-grid">
              {gruppenZahlen.map(([gruppeName, anzahl]) => (
                <button key={gruppeName} type="button" className="cw-kat-chip" onClick={onOeffneVorlagen}>
                  <div className="cw-zeile-abstand">
                    <strong>{gruppeName}</strong>
                    <span className="cw-pille cw-pille-ok">{anzahl} Typen</span>
                  </div>
                  <span className="cw-klein cw-muted">Top-3-Code-Router fähig</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Abschnitt 1: Die 6 Gedächtnisse im Detail */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Die 6 Gedächtnisse des Cortex (Detail-Inspektor)</h3>
            <p className="cw-klein cw-muted">
              Statt eines großen Prompts trennt der Cortex festes App-Wissen (Repo), persönliches Gedächtnis (Vault) und
              live gerechnete Lernstände (Logs). Klicke eine Schicht an, um Speicherort, Budget und CX-Anbindung zu sehen.
            </p>
          </div>
        </div>

        <div className="cw-g-grid">
          {GEDAECHTNISSE.map((g) => {
            const u = UPDATE_LABEL[g.updateVerhalten];
            return (
              <button
                key={g.id}
                type="button"
                className={`cw-g-kachel${aktivG === g.id ? " aktiv" : ""}`}
                onClick={() => setAktivG(g.id)}
              >
                <div className="cw-g-oben">
                  <span className="cw-g-id">{g.id}</span>
                  <span className={`cw-pille ${u.klasse}`}>{u.text}</span>
                </div>
                <strong>{g.name}</strong>
                <span className="cw-klein cw-muted">{g.kurz}</span>
              </button>
            );
          })}
        </div>

        <div className="cw-inspektor">
          <div className="cw-inspektor-kopf">
            <h4>
              {gewaehltG.id} · {gewaehltG.name}
            </h4>
            <code className="cw-code-chip">{gewaehltG.cxBezug}</code>
          </div>
          <p>{gewaehltG.beschreibung}</p>
          <div className="cw-meta-zeile">
            <span>
              <strong>Ort:</strong> <code>{gewaehltG.ort}</code>
            </span>
            <span>
              <strong>Budget:</strong> {gewaehltG.budgetHinweis}
            </span>
          </div>
          <ul className="cw-liste">
            {gewaehltG.beispielEintraege.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* Abschnitt 2: Wie der Cortex nach Fach & Thema gruppiert (CX2 cortex_frage) */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Themen- &amp; Hänger-Gruppierung (Langzeit · 7-Tage-Kurzzeit · Kürzen/Streichen)</h3>
            <p className="cw-klein cw-muted">
              Deterministisch im Rust-Kern aus <code>cortex_frage(thema)</code> (CX2) und <code>cortexe/</code> (CX1) gerechnet.
              Kein Knoten-Spinnennetz, sondern direkte Lern-Steuerung für den Tutor.
            </p>
          </div>
          <button
            type="button"
            className="cw-knopf cw-knopf-primaer"
            onClick={() => onOeffneAssemblerFuer(thema.id)}
          >
            Im Live-Assembler testen →
          </button>
        </div>

        <div className="cw-themen-tabs" role="tablist" aria-label="Cortex-Themen">
          {themen.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === thema.id}
              className={`cw-thema-chip${t.id === thema.id ? " aktiv" : ""}`}
              onClick={() => setAktivThema(t.id)}
            >
              <span className="cw-klein cw-muted">{t.fachName}</span>
              <strong>{t.titel}</strong>
              <span className={`cw-pille cw-prio-${t.pruefungsrelevanz}`}>Prüfung: {t.pruefungsrelevanz}</span>
            </button>
          ))}
        </div>

        <div className="cw-thema-detail">
          <div className="cw-thema-meta">
            <span><strong>Hauptskript:</strong> {thema.hauptskript}</span>
            <span><strong>Prüfer:</strong> {thema.pruefer}</span>
            <span><strong>Hilfsmittel:</strong> {thema.hilfsmittel}</span>
            <span><strong>Altprüfungen:</strong> {thema.altpruefungenText}</span>
          </div>

          <div className="cw-fuehrung-box">
            <div>
              <span className="cw-klein cw-muted">Automatischer Führungs-Grad (Sweller Expertise Reversal)</span>
              <strong>{fuehrung.titel}</strong>
            </div>
            <p className="cw-klein">{fuehrung.begruendung}</p>
          </div>

          <div className="cw-spalten-3">
            <div className="cw-subkarte">
              <h4>Langzeit-Stand</h4>
              <div className="cw-klein"><strong>Sitzt ({thema.langzeit.sitzt.length}):</strong></div>
              <ul className="cw-liste cw-liste-ok">
                {thema.langzeit.sitzt.map((s) => <li key={s}>{s}</li>)}
              </ul>
              <div className="cw-klein"><strong>Wackelt / Nachfragen:</strong></div>
              <ul className="cw-liste">
                {thema.langzeit.nachfragen.map((s) => <li key={s}>{s}</li>)}
              </ul>
              <div className="cw-klein"><strong>Fehlt noch:</strong></div>
              <ul className="cw-liste cw-liste-warn">
                {thema.langzeit.fehlt.map((s) => <li key={s}>{s}</li>)}
              </ul>
            </div>

            <div className="cw-subkarte">
              <h4>Kurzzeit (letzte 7 Tage)</h4>
              <p className="cw-klein cw-muted">{thema.kurzzeit7Tage.letzteEinheit}</p>
              <div className="cw-klein"><strong>Gerade geübt:</strong></div>
              <ul className="cw-liste">
                {thema.kurzzeit7Tage.geradeGeuebt.map((s) => <li key={s}>{s}</li>)}
              </ul>
              <div className="cw-klein"><strong>Nachgeprüft fehlt (vb_messung):</strong></div>
              <ul className="cw-liste cw-liste-warn">
                {thema.kurzzeit7Tage.nachgeprueftFehlt.length > 0 ? (
                  thema.kurzzeit7Tage.nachgeprueftFehlt.map((s) => <li key={s}>{s}</li>)
                ) : (
                  <li className="cw-muted">Keine offenen Lücken</li>
                )}
              </ul>
              <div className="cw-klein"><strong>Beobachtung:</strong></div>
              <ul className="cw-liste">
                {thema.kurzzeit7Tage.beobachtet.map((s) => <li key={s}>{s}</li>)}
              </ul>
            </div>

            <div className="cw-subkarte">
              <h4>Was wirkt · Hänger · Kürzen</h4>
              <div className="cw-klein"><strong>Was wirkt:</strong></div>
              <p className="cw-klein">{thema.langzeit.wasWirkt}</p>
              <div className="cw-klein"><strong>Hänger:</strong></div>
              {thema.haenger.length > 0 ? (
                <ul className="cw-liste cw-liste-warn">
                  {thema.haenger.map((h) => (
                    <li key={h.text}>
                      {h.text} <span className="cw-pille cw-pille-warn">{h.anzahl}× · {h.vorlageKey}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="cw-klein cw-muted">Keine aktuellen Hänger.</p>
              )}
              {thema.ursache && (
                <p className="cw-klein">
                  <strong>Ursache (KW13):</strong> {thema.ursache}
                </p>
              )}
              <div className="cw-klein"><strong>Kürzen / Streichen:</strong></div>
              <ul className="cw-liste cw-liste-ok">
                {thema.kuerzenStreichen.map((k) => <li key={k}>{k}</li>)}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Abschnitt 3: Zugriffsmatrix */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Zugriffsmatrix: Wer darf welches Gedächtnis lesen, vorschlagen oder ändern?</h3>
            <p className="cw-klein cw-muted">
              Harte Grenze im Code: Der laufende Tutor darf nie sein eigenes Playbook umschreiben — Pflege passiert immer
              entkoppelt über Reflector/Curator + Diff.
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
                <th>G6 Pflege-Log</th>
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
