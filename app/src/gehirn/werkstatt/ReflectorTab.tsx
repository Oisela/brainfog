import { useState } from "react";
import type { DiffVorschlag, ReflectorEintrag } from "./daten";

const AKTION_LABEL: Record<DiffVorschlag["aktion"], string> = {
  neu: "+ Neuer Baustein",
  schaerfen: "~ Baustein schärfen",
  zaehler: "↑ Zähler bestätigen",
  zusammenlegen: "⇄ Zusammenlegen",
};

const STATUS_LABEL: Record<DiffVorschlag["status"], string> = {
  offen: "offen",
  uebernommen: "übernommen",
  verworfen: "verworfen",
};

export function ReflectorTab({
  diffs,
  log,
  zeigeSimulator = false,
  onDiffUebernehmen,
  onDiffVerwerfen,
  onAbschlussFeedback,
  onRollbackLog,
}: {
  diffs: readonly DiffVorschlag[];
  log: readonly ReflectorEintrag[];
  /** Shown only in Einstellungen → Tutor-Werkstatt; hidden in the daily Gehirn view. */
  zeigeSimulator?: boolean;
  onDiffUebernehmen: (id: string) => void;
  onDiffVerwerfen: (id: string) => void;
  onAbschlussFeedback: (eingabe: {
    fach: string;
    einheit: "lektion" | "uebung";
    bewertung: "gut" | "mittel" | "hakelig";
    notiz: string;
  }) => void;
  onRollbackLog: (id: string) => void;
}) {
  const [fbFach, setFbFach] = useState("qm");
  const [fbEinheit, setFbEinheit] = useState<"lektion" | "uebung">("uebung");
  const [fbRating, setFbRating] = useState<"gut" | "mittel" | "hakelig">("mittel");
  const [fbNotiz, setFbNotiz] = useState(
    "Bei den 4 Stetigkeitsgleichungen am Potentialtopf fehlte die Nummerierung und die Markierung von x = ±a.",
  );

  const offen = diffs.filter((d) => d.status === "offen");
  const erledigt = diffs.filter((d) => d.status !== "offen");

  return (
    <div className="cw-stapel">
      {/* Abschluss-Feedback-Simulator: ausschließlich in Einstellungen → Tutor-Werkstatt */}
      {zeigeSimulator && (
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Abschluss-Feedback testen (so füttert das Ende jeder Lektion/Übung den Reflector)</h3>
            <p className="cw-klein cw-muted">
              1-Klick-Bewertung + optionaler Satz: Ohne Notiz bleibt alles stabil; mit Notiz erzeugt die Hintergrund-KI
              (Reflector + Curator) einen konkreten Delta-Diff darunter.
            </p>
          </div>
        </div>
        <div className="cw-assembler-form">
          <label className="cw-feld">
            <span className="cw-klein cw-muted">Fach</span>
            <select value={fbFach} onChange={(e) => setFbFach(e.target.value)}>
              <option value="optik">Optik</option>
              <option value="analysis-3">Analysis III</option>
              <option value="qm">Theoretische Physik III (QM)</option>
            </select>
          </label>
          <label className="cw-feld">
            <span className="cw-klein cw-muted">Art</span>
            <select value={fbEinheit} onChange={(e) => setFbEinheit(e.target.value as "lektion" | "uebung")}>
              <option value="lektion">Ende einer Lektion</option>
              <option value="uebung">Ende einer Übung</option>
            </select>
          </label>
          <div className="cw-feld">
            <span className="cw-klein cw-muted">Wie war es? (1 Klick)</span>
            <div className="cw-tags">
              {(
                [
                  ["gut", "👍 Sehr gut"],
                  ["mittel", "😐 Mittel"],
                  ["hakelig", "👎 Hakelig"],
                ] as const
              ).map(([wert, label]) => (
                <button
                  key={wert}
                  type="button"
                  className={`cw-filter-chip${fbRating === wert ? " aktiv" : ""}`}
                  onClick={() => setFbRating(wert)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <label className="cw-feld cw-feld-breit">
            <span className="cw-klein cw-muted">Optional: Was war problematisch oder besonders gut?</span>
            <div className="cw-feedback-zeile">
              <input
                type="text"
                value={fbNotiz}
                onChange={(e) => setFbNotiz(e.target.value)}
                placeholder="Leer lassen = Gold bleibt unverändert …"
              />
              <button
                type="button"
                className="cw-knopf cw-knopf-primaer"
                onClick={() =>
                  onAbschlussFeedback({
                    fach: fbFach,
                    einheit: fbEinheit,
                    bewertung: fbRating,
                    notiz: fbNotiz.trim(),
                  })
                }
              >
                Reflector-Lauf auslösen
              </button>
            </div>
          </label>
        </div>
      </section>
      )}

      {/* Offene Diff-Vorschläge */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Rückfragen an Gold-Kern &amp; Standard ({offen.length}) — Persönliches läuft automatisch</h3>
            <p className="cw-klein cw-muted">
              Persönliche &amp; fachliche Deltas (<strong>G3/G4</strong>) pflegt der Curator automatisch im Hintergrund
              (mit 1-Klick-Rückgängig im Protokoll darunter). Nur wenn er eine Änderung am geschützten{" "}
              <strong>Gold-Kern (G1)</strong> oder an <strong>Standard-Vorlagen (G2)</strong> vorschlägt, fragt er hier aktiv nach deinem OK.
            </p>
          </div>
        </div>

        {offen.length === 0 ? (
          <div className="cw-leer-box">
            <p>Alle Vorschläge sind entschieden. Oben kannst du jederzeit ein neues Abschluss-Feedback simulieren.</p>
          </div>
        ) : (
          <div className="cw-stapel-eng">
            {offen.map((d) => (
              <article key={d.id} className="cw-diff-karte">
                <div className="cw-zeile-abstand">
                  <div className="cw-tags">
                    <span className="cw-pille cw-pille-info">{AKTION_LABEL[d.aktion]}</span>
                    <span className="cw-pille cw-pille-ok">
                      Ziel: {d.zielEbene}
                      {d.zielFach ? ` (${d.zielFach})` : ""}
                    </span>
                    <span className="cw-pille cw-pille-neutral">Modus: {d.zielModus}</span>
                    <span className="cw-klein cw-muted">{d.zeit}</span>
                  </div>
                  <span className="cw-klein cw-muted">{d.budgetEffekt}</span>
                </div>

                <div className="cw-klein">
                  <strong>Auslöser / Quelle:</strong> {d.quelle}
                </div>
                <div className="cw-gedanke">
                  <strong>Reflector-Gedanke:</strong> {d.reflectorGedanke}
                </div>

                <div className="cw-diff-vergleich">
                  <div className="cw-diff-alt">
                    <span className="cw-klein cw-muted">Vorher</span>
                    <p>{d.altText ?? "— Noch kein Baustein vorhanden —"}</p>
                  </div>
                  <div className="cw-diff-neu">
                    <span className="cw-klein cw-text-ok">Vorschlag: {d.neuTitel}</span>
                    <p>{d.neuText}</p>
                  </div>
                </div>

                <div className="cw-aktionen">
                  <button type="button" className="cw-knopf cw-knopf-primaer" onClick={() => onDiffUebernehmen(d.id)}>
                    In Cortex übernehmen
                  </button>
                  <button type="button" className="cw-knopf" onClick={() => onDiffVerwerfen(d.id)}>
                    Verwerfen
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        {erledigt.length > 0 && (
          <div className="cw-erledigt-zeile cw-klein cw-muted">
            In dieser Sitzung entschieden: {erledigt.map((d) => `${d.neuTitel} (${STATUS_LABEL[d.status]})`).join(" · ")}
          </div>
        )}
      </section>

      {/* Chronologisches Protokoll */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Protokoll: Was hat der Reflector / Curator zuletzt gemacht?</h3>
            <p className="cw-klein cw-muted">
              Vollständiges Append-Only-Log (G6) — nachvollziehbar, was der Cortex gelernt hat, warum, und jederzeit
              zurückrollbar.
            </p>
          </div>
        </div>

        <ol className="cw-log-liste">
          {log.map((e) => (
            <li key={e.id} className="cw-log-zeile">
              <div className="cw-zeile-abstand">
                <div className="cw-tags">
                  <span className={`cw-pille ${e.phase === "Reflector" ? "cw-pille-info" : "cw-pille-ok"}`}>
                    {e.phase}
                  </span>
                  <span className="cw-klein cw-muted">{e.zeit}</span>
                  <strong>{e.ausloeser}</strong>
                </div>
                {e.rueckgaengigMoeglich && (
                  <button type="button" className="cw-mini-knopf" onClick={() => onRollbackLog(e.id)}>
                    Rückgängig
                  </button>
                )}
              </div>
              <p className="cw-klein">
                <strong>Gedanke:</strong> {e.gedanke}
              </p>
              <p className="cw-klein cw-muted">
                <strong>Ergebnis:</strong> {e.ergebnis}
              </p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
