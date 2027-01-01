import { useState } from "react";
import { uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import type { DiffVorschlag, ReflectorEintrag } from "./daten";

const AKTION_LABEL: Record<DiffVorschlag["aktion"], { de: string; en: string }> = {
  neu: { de: "+ Neuer Baustein", en: "+ New building block" },
  schaerfen: { de: "~ Baustein schärfen", en: "~ Refine building block" },
  zaehler: { de: "↑ Zähler bestätigen", en: "↑ Confirm counter" },
  zusammenlegen: { de: "⇄ Zusammenlegen", en: "⇄ Merge" },
};

const STATUS_LABEL: Record<DiffVorschlag["status"], { de: string; en: string }> = {
  offen: { de: "offen", en: "open" },
  uebernommen: { de: "übernommen", en: "applied" },
  verworfen: { de: "verworfen", en: "dismissed" },
};

function labelFuer<T extends string>(map: Record<T, { de: string; en: string }>, key: T, sprache: AppSprache): string {
  return uebersetze(sprache, map[key].de, map[key].en);
}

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
  const [sprache] = useAppSprache();
  const [fbFach, setFbFach] = useState("qm");
  const [fbEinheit, setFbEinheit] = useState<"lektion" | "uebung">("uebung");
  const [fbRating, setFbRating] = useState<"gut" | "mittel" | "hakelig">("mittel");
  const [fbNotiz, setFbNotiz] = useState(() =>
    uebersetze(
      sprache,
      "Bei den 4 Stetigkeitsgleichungen am Potentialtopf fehlte die Nummerierung und die Markierung von x = ±a.",
      "The 4 continuity equations at the potential well lacked numbering and markers for x = ±a.",
    ),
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
            <h3>
              {uebersetze(
                sprache,
                "Abschluss-Feedback testen (so füttert das Ende jeder Lektion/Übung den Reflector)",
                "Test closing feedback (how the end of every lesson/exercise feeds the Reflector)",
              )}
            </h3>
            <p className="cw-klein cw-muted">
              {uebersetze(
                sprache,
                "1-Klick-Bewertung + optionaler Satz: Ohne Notiz bleibt alles stabil; mit Notiz erzeugt die Hintergrund-KI (Reflector + Curator) einen konkreten Delta-Diff darunter.",
                "1-click rating + optional sentence: without a note everything stays stable; with a note the background AI (Reflector + Curator) generates a concrete delta diff below.",
              )}
            </p>
          </div>
        </div>
        <div className="cw-assembler-form">
          <label className="cw-feld">
            <span className="cw-klein cw-muted">{uebersetze(sprache, "Fach", "Subject")}</span>
            <select value={fbFach} onChange={(e) => setFbFach(e.target.value)}>
              <option value="optik">{uebersetze(sprache, "Optik", "Optics")}</option>
              <option value="analysis-3">{uebersetze(sprache, "Analysis III", "Calculus III")}</option>
              <option value="qm">{uebersetze(sprache, "Theoretische Physik III (QM)", "Theoretical Physics III (QM)")}</option>
            </select>
          </label>
          <label className="cw-feld">
            <span className="cw-klein cw-muted">{uebersetze(sprache, "Art", "Type")}</span>
            <select value={fbEinheit} onChange={(e) => setFbEinheit(e.target.value as "lektion" | "uebung")}>
              <option value="lektion">{uebersetze(sprache, "Ende einer Lektion", "End of a lesson")}</option>
              <option value="uebung">{uebersetze(sprache, "Ende einer Übung", "End of an exercise")}</option>
            </select>
          </label>
          <div className="cw-feld">
            <span className="cw-klein cw-muted">{uebersetze(sprache, "Wie war es? (1 Klick)", "How was it? (1 click)")}</span>
            <div className="cw-tags">
              {(
                [
                  ["gut", uebersetze(sprache, "👍 Sehr gut", "👍 Great")],
                  ["mittel", uebersetze(sprache, "😐 Mittel", "😐 Mixed")],
                  ["hakelig", uebersetze(sprache, "👎 Hakelig", "👎 Rough")],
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
            <span className="cw-klein cw-muted">
              {uebersetze(
                sprache,
                "Optional: Was war problematisch oder besonders gut?",
                "Optional: What was problematic or especially good?",
              )}
            </span>
            <div className="cw-feedback-zeile">
              <input
                type="text"
                value={fbNotiz}
                onChange={(e) => setFbNotiz(e.target.value)}
                placeholder={uebersetze(
                  sprache,
                  "Leer lassen = Gold bleibt unverändert …",
                  "Leave blank = Gold stays unchanged …",
                )}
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
                {uebersetze(sprache, "Reflector-Lauf auslösen", "Trigger Reflector run")}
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
            <h3>
              {sprache === "en"
                ? `Approval requests for Gold Core & Standard (${offen.length}) — Personal runs automatically`
                : `Rückfragen an Gold-Kern & Standard (${offen.length}) — Persönliches läuft automatisch`}
            </h3>
            <p className="cw-klein cw-muted">
              {sprache === "en" ? (
                <>
                  Personal &amp; subject deltas (<strong>G3/G4</strong>) are maintained automatically in the background
                  by the Curator (with 1-click undo in the log below). It only asks for your approval here when proposing
                  a change to the protected <strong>Gold Core (G1)</strong> or <strong>Standard Templates (G2)</strong>.
                </>
              ) : (
                <>
                  Persönliche &amp; fachliche Deltas (<strong>G3/G4</strong>) pflegt der Curator automatisch im Hintergrund
                  (mit 1-Klick-Rückgängig im Protokoll darunter). Nur wenn er eine Änderung am geschützten{" "}
                  <strong>Gold-Kern (G1)</strong> oder an <strong>Standard-Vorlagen (G2)</strong> vorschlägt, fragt er hier aktiv nach deinem OK.
                </>
              )}
            </p>
          </div>
        </div>

        {offen.length === 0 ? (
          <div className="cw-leer-box">
            <p>
              {uebersetze(
                sprache,
                "Alle Vorschläge sind entschieden. Oben kannst du jederzeit ein neues Abschluss-Feedback simulieren.",
                "All proposals have been decided. You can simulate new closing feedback above at any time.",
              )}
            </p>
          </div>
        ) : (
          <div className="cw-stapel-eng">
            {offen.map((d) => (
              <article key={d.id} className="cw-diff-karte">
                <div className="cw-zeile-abstand">
                  <div className="cw-tags">
                    <span className="cw-pille cw-pille-info">{labelFuer(AKTION_LABEL, d.aktion, sprache)}</span>
                    <span className="cw-pille cw-pille-ok">
                      {uebersetze(sprache, "Ziel", "Target")}: {d.zielEbene}
                      {d.zielFach ? ` (${d.zielFach})` : ""}
                    </span>
                    <span className="cw-pille cw-pille-neutral">
                      {uebersetze(sprache, "Modus", "Mode")}: {d.zielModus}
                    </span>
                    <span className="cw-klein cw-muted">{d.zeit}</span>
                  </div>
                  <span className="cw-klein cw-muted">{d.budgetEffekt}</span>
                </div>

                <div className="cw-klein">
                  <strong>{uebersetze(sprache, "Auslöser / Quelle", "Trigger / source")}:</strong> {d.quelle}
                </div>
                <div className="cw-gedanke">
                  <strong>{uebersetze(sprache, "Reflector-Gedanke", "Reflector thought")}:</strong> {d.reflectorGedanke}
                </div>

                <div className="cw-diff-vergleich">
                  <div className="cw-diff-alt">
                    <span className="cw-klein cw-muted">{uebersetze(sprache, "Vorher", "Before")}</span>
                    <p>{d.altText ?? uebersetze(sprache, "— Noch kein Baustein vorhanden —", "— No existing block yet —")}</p>
                  </div>
                  <div className="cw-diff-neu">
                    <span className="cw-klein cw-text-ok">
                      {uebersetze(sprache, "Vorschlag", "Proposal")}: {d.neuTitel}
                    </span>
                    <p>{d.neuText}</p>
                  </div>
                </div>

                <div className="cw-aktionen">
                  <button type="button" className="cw-knopf cw-knopf-primaer" onClick={() => onDiffUebernehmen(d.id)}>
                    {uebersetze(sprache, "In Cortex übernehmen", "Apply to Cortex")}
                  </button>
                  <button type="button" className="cw-knopf" onClick={() => onDiffVerwerfen(d.id)}>
                    {uebersetze(sprache, "Verwerfen", "Dismiss")}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        {erledigt.length > 0 && (
          <div className="cw-erledigt-zeile cw-klein cw-muted">
            {uebersetze(sprache, "In dieser Sitzung entschieden", "Decided in this session")}:{" "}
            {erledigt.map((d) => `${d.neuTitel} (${labelFuer(STATUS_LABEL, d.status, sprache)})`).join(" · ")}
          </div>
        )}
      </section>

      {/* Chronologisches Protokoll */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>
              {uebersetze(
                sprache,
                "Protokoll: Was hat der Reflector / Curator zuletzt gemacht?",
                "Log: What did the Reflector / Curator do recently?",
              )}
            </h3>
            <p className="cw-klein cw-muted">
              {uebersetze(
                sprache,
                "Vollständiges Append-Only-Log (G6) — nachvollziehbar, was der Cortex gelernt hat, warum, und jederzeit zurückrollbar.",
                "Complete append-only log (G6) — traceable record of what Cortex learned, why, and reversible at any time.",
              )}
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
                    {uebersetze(sprache, "Rückgängig", "Undo")}
                  </button>
                )}
              </div>
              <p className="cw-klein">
                <strong>{uebersetze(sprache, "Gedanke", "Thought")}:</strong> {e.gedanke}
              </p>
              <p className="cw-klein cw-muted">
                <strong>{uebersetze(sprache, "Ergebnis", "Result")}:</strong> {e.ergebnis}
              </p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
