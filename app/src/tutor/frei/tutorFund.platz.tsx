import { useEffect, useState, useSyncExternalStore } from "react";
import { fuelle, type Plaetze } from "../../design/steckplatz";
import { tutorFund } from "./tutorFund";
import "./tutor-fund.css";

/**
 * Calm, product-native check-off animation & quick-choice strip rendered inside `HansLeiste`'s
 * `inhalt` slot (directly above the tutor input, never floating over the whiteboard).
 * Testable via `data-testid="tutor-fund"` and `data-stand="laeuft" | "fertig"`.
 */
export function TutorFundStreifen({ ansicht }: Plaetze["inhalt"]) {
  const s = useSyncExternalStore(tutorFund.abonniere, tutorFund.zustand, tutorFund.zustand);
  const [fertigBis, setFertigBis] = useState(0);
  const [detailsOffen, setDetailsOffen] = useState(true);
  const [runde, setRunde] = useState(0);

  useEffect(() => {
    if (s?.art !== "fund") return;
    setFertigBis(0);
    setDetailsOffen(true);
    const timers: number[] = [];
    for (let i = 1; i <= s.punkte.length; i++) {
      timers.push(window.setTimeout(() => setFertigBis(i), i * 480));
    }
    if (s.autoKompakt) {
      timers.push(window.setTimeout(() => setDetailsOffen(false), s.punkte.length * 480 + 950));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [s?.art === "fund" ? s.lauf : 0, runde]);

  if (!s) return null;
  if (ansicht !== "tutor" && ansicht !== "dateien" && ansicht !== "heute") return null;

  if (s.art === "frage") {
    return (
      <div className="tutor-fund" data-testid="tutor-fund" data-art="frage" role="region" aria-label="Antwort des Tutors">
        <div className="tutor-fund-kopf">
          <span className="tutor-fund-frage">Du: „{s.frage}“</span>
          <button type="button" className="tutor-fund-zu" aria-label="Schließen" onClick={tutorFund.leere}>
            ×
          </button>
        </div>
        <p className="tutor-fund-text">{s.antwort}</p>
        <div className="tutor-fund-aktionen">
          {s.aktionen.map((a) => (
            <button
              key={a.label}
              type="button"
              className={a.primaer ? "primaer" : undefined}
              onClick={a.onClick}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const alleFertig = fertigBis >= s.punkte.length;

  return (
    <div
      className={`tutor-fund${alleFertig ? " fertig" : " laeuft"}`}
      data-testid="tutor-fund"
      data-art="fund"
      data-stand={alleFertig ? "fertig" : "laeuft"}
      data-gefunden={String(fertigBis)}
      role="status"
      aria-live="polite"
    >
      <div className="tutor-fund-kopf">
        <div className="tutor-fund-chips">
          <span className="tutor-fund-titel">
            {alleFertig ? `✓ ${s.titel}` : `${s.titel} …`}
          </span>
          {s.punkte.map((p, idx) => {
            const ok = idx < fertigBis;
            const aktiv = idx === fertigBis && !alleFertig;
            return (
              <span
                key={p.id}
                className={`tutor-fund-chip${ok ? " ok" : aktiv ? " aktiv" : ""}`}
                data-fund-id={p.id}
                data-fund-ok={ok ? "1" : "0"}
                title={p.detail}
              >
                <span className="tutor-fund-haken" aria-hidden="true">
                  {ok ? "✓" : aktiv ? "●" : "○"}
                </span>
                {p.kurz}
              </span>
            );
          })}
        </div>
        <div className="tutor-fund-knoepfe">
          <button
            type="button"
            className="tutor-fund-klein"
            aria-expanded={detailsOffen}
            onClick={() => setDetailsOffen((v) => !v)}
          >
            {detailsOffen ? "Weniger ▴" : "Details ▾"}
          </button>
          <button
            type="button"
            className="tutor-fund-klein"
            title="Prüf-Animation nochmal abspielen"
            aria-label="Nochmal abspielen"
            onClick={() => setRunde((r) => r + 1)}
          >
            ↻
          </button>
          <button type="button" className="tutor-fund-zu" aria-label="Schließen" onClick={tutorFund.leere}>
            ×
          </button>
        </div>
      </div>

      {detailsOffen && (
        <ul className="tutor-fund-liste">
          {s.punkte.map((p, idx) => {
            const ok = idx < fertigBis;
            const aktiv = idx === fertigBis && !alleFertig;
            return (
              <li key={p.id} className={`tutor-fund-zeile${ok ? " ok" : aktiv ? " aktiv" : " offen"}`}>
                <span className="tutor-fund-haken" aria-hidden="true">
                  {ok ? "✓" : aktiv ? "●" : "○"}
                </span>
                <strong>{p.kurz}:</strong> <span>{ok || aktiv ? p.detail : "wartet …"}</span>
              </li>
            );
          })}
        </ul>
      )}

      {s.aktion && alleFertig && (
        <div className="tutor-fund-aktionen">
          <button type="button" className={s.aktion.primaer ? "primaer" : undefined} onClick={s.aktion.onClick}>
            {s.aktion.label}
          </button>
        </div>
      )}
    </div>
  );
}

fuelle("inhalt", TutorFundStreifen, -5);
