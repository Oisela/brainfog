import { useMemo } from "react";
import {
  assembleCortexBriefing,
  baue5FragenCheck,
  type AssemblerAuftrag,
  type CortexThemaStand,
  type DeltaBaustein,
  type ModellId,
  type Modus,
  type VorlageGrundtyp,
} from "./daten";
import { KachelSkizze } from "./KachelSkizze";
import { geruestAlsText } from "./vorlagenGeruest";

const MODI: readonly { id: Exclude<Modus, "alle">; name: string }[] = [
  { id: "lektion", name: "Lektion vorbereiten" },
  { id: "uebung", name: "Übungsblatt begleiten" },
  { id: "vorlesung", name: "Vorlesung aufarbeiten" },
  { id: "zwischenfrage", name: "Zwischenfrage („hä?“)" },
];

const MODELLE: readonly { id: Exclude<ModellId, "alle">; name: string }[] = [
  { id: "claude-sonnet", name: "Claude Sonnet" },
  { id: "claude-opus", name: "Claude Opus" },
  { id: "gemini-flash", name: "Gemini Flash" },
  { id: "gemini-pro", name: "Gemini Pro" },
  { id: "gpt", name: "GPT" },
];

const BEISPIEL_WUENSCHE: Record<string, string> = {
  "optik-brewster": "Erkläre den Brewster-Winkel an der Grenzfläche mit Polarisation und Herleitung von tan(θ_B)",
  "ana3-residuensatz": "Zeige mir den Residuensatz am Pol 2. Ordnung mit Konturintegral in der komplexen Ebene",
  "qm-potentialtopf": "Vergleiche unendlichen und endlichen Potentialtopf mit Wellenfunktion ψ(x) und Tunneleffekt",
};

export function AssemblerTab({
  auftrag,
  onAuftrag,
  bausteine,
  katalog,
  themen,
}: {
  auftrag: AssemblerAuftrag;
  onAuftrag: (neu: AssemblerAuftrag) => void;
  bausteine: readonly DeltaBaustein[];
  katalog: readonly VorlageGrundtyp[];
  themen: readonly CortexThemaStand[];
}) {
  const briefing = useMemo(
    () => assembleCortexBriefing(auftrag, bausteine, katalog, themen),
    [auftrag, bausteine, katalog, themen],
  );
  const denkSchritte = useMemo(() => baue5FragenCheck(briefing, auftrag.modus), [briefing, auftrag.modus]);

  const tokenBalken = [
    { name: "G1 Gold-Kern", wert: briefing.tokens.gold, klasse: "cw-balken-gold" },
    { name: "Modus", wert: briefing.tokens.modus, klasse: "cw-balken-modus" },
    { name: `G4 Fach (${briefing.thema.fachName})`, wert: briefing.tokens.fach, klasse: "cw-balken-fach" },
    { name: "G3 Persönlich", wert: briefing.tokens.persoenlich, klasse: "cw-balken-pers" },
    { name: `Modell (${auftrag.modell})`, wert: briefing.tokens.modell, klasse: "cw-balken-mod" },
    { name: "G5 Themen-Stand", wert: briefing.tokens.themenStand, klasse: "cw-balken-stand" },
    { name: "G2 Top-3-Index", wert: briefing.tokens.top3Index, klasse: "cw-balken-top3" },
  ];

  const maxTokenBudget = 3000;
  const auslastung = Math.min(100, Math.round((briefing.tokens.gesamt / maxTokenBudget) * 100));

  return (
    <div className="cw-stapel">
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Live-Cortex-Assembler: Was bekommt der Tutor genau für diesen Auftrag?</h3>
            <p className="cw-klein cw-muted">
              Stups den Cortex an: Ändere Fach, Modus, Modell oder Wunsch — oder bearbeite eine Regel im Reiter „Regeln &amp;
              Playbook“. Hier siehst du live, wie der Code genau das passende Paket zusammenbaut.
            </p>
          </div>
          <div className="cw-metrik-gruppe">
            <span className="cw-pille cw-pille-ok">
              Gesamt: ~{briefing.tokens.gesamt} / {maxTokenBudget} Token ({auslastung} %)
            </span>
          </div>
        </div>

        <div className="cw-assembler-form">
          <label className="cw-feld">
            <span className="cw-klein cw-muted">Fach &amp; Thema (G4 + G5)</span>
            <select
              value={auftrag.themaId}
              onChange={(e) => {
                const id = e.target.value;
                onAuftrag({ ...auftrag, themaId: id, wunsch: BEISPIEL_WUENSCHE[id] ?? auftrag.wunsch });
              }}
            >
              {themen.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.fachName} · {t.titel}
                </option>
              ))}
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Modus</span>
            <select
              value={auftrag.modus}
              onChange={(e) => onAuftrag({ ...auftrag, modus: e.target.value as AssemblerAuftrag["modus"] })}
            >
              {MODI.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Aktives Modell (konkrete Version)</span>
            <select
              value={auftrag.modell === "claude" ? "claude-sonnet" : auftrag.modell === "gemini" ? "gemini-flash" : auftrag.modell}
              onChange={(e) => onAuftrag({ ...auftrag, modell: e.target.value as AssemblerAuftrag["modell"] })}
            >
              {MODELLE.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Lektions-Tiefe (Sitzung)</span>
            <select
              value={auftrag.tiefe ?? "auto"}
              onChange={(e) => onAuftrag({ ...auftrag, tiefe: e.target.value as AssemblerAuftrag["tiefe"] })}
            >
              <option value="auto">Auto (Standard · aus G5)</option>
              <option value="knapp">Knapp (Override)</option>
              <option value="standard">Standard (Override)</option>
              <option value="ausfuehrlich">Ausführlich (Override)</option>
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Skriptum-Niveau (Sitzung)</span>
            <select
              value={auftrag.skriptum ?? "auto"}
              onChange={(e) => onAuftrag({ ...auftrag, skriptum: e.target.value as AssemblerAuftrag["skriptum"] })}
            >
              <option value="auto">Auto (Standard · G4 + G5)</option>
              <option value="unter">Unter Skriptum (Intuition)</option>
              <option value="genau">Genau Skriptum</option>
              <option value="ueber">Über Skriptum (Vertiefung)</option>
            </select>
          </label>

          <label className="cw-feld cw-feld-breit">
            <span className="cw-klein cw-muted">Erklär-Wunsch / Aufgabe (füttert den Top-3-Vorlagen-Router)</span>
            <input
              type="text"
              value={auftrag.wunsch}
              onChange={(e) => onAuftrag({ ...auftrag, wunsch: e.target.value })}
              placeholder="z. B. Zeige mir Konturintegral, Strahlengang oder Potentialtopf …"
            />
          </label>
        </div>

        <div className="cw-subkarte">
          <div className="cw-zeile-abstand">
            <span className="cw-klein">
              <strong>Stoff-Grenze:</strong> {briefing.skriptGrenze}
            </span>
            <span className={`cw-pille ${briefing.istOverride ? "cw-pille-warn" : "cw-pille-ok"}`}>
              {briefing.istOverride ? "Sitzungs-Override (G1/G3/G5 bleiben unberührt)" : "Auto aktiv (G5/G4 steuern)"}
            </span>
          </div>
        </div>

        {/* Token-Aufteilung */}
        <div className="cw-token-box">
          <div className="cw-token-leiste" aria-label="Token-Verteilung je Schicht">
            {tokenBalken.map((b) =>
              b.wert > 0 ? (
                <div
                  key={b.name}
                  className={`cw-token-seg ${b.klasse}`}
                  style={{ flexGrow: b.wert }}
                  title={`${b.name}: ~${b.wert} Token`}
                />
              ) : null,
            )}
          </div>
          <div className="cw-token-legende">
            {tokenBalken.map((b) => (
              <span key={b.name} className="cw-klein">
                <i className={`cw-punkt ${b.klasse}`} /> {b.name}: <strong>{b.wert}</strong>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 5-Fragen-Denkschleife (Pedagogical Chain-of-Thought) */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>5-Fragen-Denkschleife des Tutors (bevor er die erste Kachel zeichnet)</h3>
            <p className="cw-klein cw-muted">
              Schließt die „Diagnostic Gap“ (Macina 2025 / MRBench): genau diese 5 Fragen klärt der Tutor vorab aus dem
              Cortex-Paket, damit er wirklich versteht, <em>was</em> er wie erklären soll.
            </p>
          </div>
        </div>
        <ol className="cw-cot-liste">
          {denkSchritte.map((s) => (
            <li key={s.nr} className="cw-cot-schritt">
              <div className="cw-zeile-abstand">
                <strong>
                  {s.nr}. {s.titel}
                </strong>
                <span className="cw-pille cw-pille-neutral">{s.theorie}</span>
              </div>
              <p className="cw-klein">{s.antwort}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Top-3-Vorlagen-Router */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Top-3-Vorlagen vom Code-Router (statt alle {katalog.length} HTML-Seiten im Prompt)</h3>
            <p className="cw-klein cw-muted">
              Der Tutor sieht nur diese 3 Treffer + Kopplungs-Hinweis und ruft erst für seine Wahl{" "}
              <code>erklaer_vorlagen(key)</code> auf.
            </p>
          </div>
        </div>
        <div className="cw-spalten-3">
          {briefing.top3.map((r, idx) => (
            <div key={r.vorlage.key} className={`cw-subkarte${idx === 0 ? " cw-subkarte-fokus" : ""}`}>
              <div className="cw-zeile-abstand">
                <span className="cw-pille cw-pille-info">#{idx + 1} · Score {r.score}</span>
                <code>{r.vorlage.key}</code>
              </div>
              <KachelSkizze art={r.vorlage.skizze} />
              <strong>{r.vorlage.titel}</strong>
              <p className="cw-klein cw-muted">{r.vorlage.kopplung}</p>
              <div className="cw-tags">
                {r.treffer.length > 0 ? (
                  r.treffer.map((t) => (
                    <span key={t} className="cw-pille cw-pille-ok">
                      Treffer: {t}
                    </span>
                  ))
                ) : (
                  <span className="cw-pille cw-pille-neutral">Qualitäts-Fallback</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Zusammengebautes Briefing nach Schichten */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Zusammengebautes Tutor-Briefing (Live-Vorschau)</h3>
            <p className="cw-klein cw-muted">
              Genau diese Bausteine gehen jetzt an <strong>{auftrag.modell.toUpperCase()}</strong> im Modus{" "}
              <strong>{auftrag.modus}</strong>. Alle anderen Fächer und inaktive Bausteine bleiben draußen.
            </p>
          </div>
          <span className="cw-pille cw-pille-warn">Führung: {briefing.fuehrung.titel}</span>
        </div>

        <div className="cw-spalten-2">
          <div className="cw-subkarte">
            <h4>Eingezogene Delta-Bausteine ({
              briefing.schichten.gold.length +
              briefing.schichten.modus.length +
              briefing.schichten.fach.length +
              briefing.schichten.persoenlich.length +
              briefing.schichten.modell.length
            })</h4>
            {(
              [
                ["G1 · Gold-Kern (fest)", briefing.schichten.gold],
                ["G1 · Modus-Bausteine", briefing.schichten.modus],
                [`G4 · Fach (${briefing.thema.fachName})`, briefing.schichten.fach],
                ["G3 · Persönlicher Stil", briefing.schichten.persoenlich],
                [`G3 · Modell-Zusatz (${auftrag.modell})`, briefing.schichten.modell],
              ] as const
            ).map(([label, liste]) => (
              <div key={label} className="cw-briefing-gruppe">
                <div className="cw-klein cw-muted"><strong>{label} ({liste.length})</strong></div>
                {liste.length === 0 ? (
                  <p className="cw-klein cw-muted">— Keine aktiven Bausteine für diese Kombination —</p>
                ) : (
                  <ul className="cw-liste">
                    {liste.map((b) => (
                      <li key={b.id}>
                        <strong>{b.titel}:</strong> {b.text}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>

          <div className="cw-subkarte">
            <h4>G5 · Dynamischer Themen-Zettel (an den Tutor)</h4>
            <pre className="cw-pre">
{`[CORTEX-BRIEFING · ${briefing.thema.fachName} · ${auftrag.modus.toUpperCase()}]
Thema: ${briefing.thema.titel}
Anker: ${briefing.thema.hauptskript} | Prüfer: ${briefing.thema.pruefer}
Hilfsmittel: ${briefing.thema.hilfsmittel}
Prüfung: ${briefing.thema.altpruefungenText}

FÜHRUNGS-GRAD (Sweller): ${briefing.fuehrung.titel}
→ ${briefing.fuehrung.begruendung}

KÜRZEN / STREICHEN:
${briefing.thema.kuerzenStreichen.map((k) => `- ${k}`).join("\n")}

AKTUELLE HÄNGER & URSACHE:
${briefing.thema.haenger.length > 0 ? briefing.thema.haenger.map((h) => `- ${h.text} (${h.anzahl}×)`).join("\n") : "- Keine"}
${briefing.thema.ursache ? `Ursache: ${briefing.thema.ursache}` : ""}

WAS WIRKT:
- ${briefing.thema.langzeit.wasWirkt}

TOP-3-VORLAGEN (Code-Router):
${briefing.top3.map((r, i) => `${i + 1}. ${r.vorlage.key} — ${r.vorlage.kopplung}`).join("\n")}${briefing.top3[0] ? `\n\n${geruestAlsText(briefing.top3[0].vorlage.key)}` : ""}`}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}
