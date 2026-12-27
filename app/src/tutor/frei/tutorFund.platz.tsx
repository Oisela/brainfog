import { useSyncExternalStore } from "react";
import { fuelle, type Plaetze } from "../../design/steckplatz";
import { tutorFund } from "./tutorFund";
import "./tutor-fund.css";

/**
 * Direct-question quick-choice reply rendered inside `HansLeiste`'s `inhalt` slot.
 * (Preparation check-off animations live UP TOP in `Statusleiste`, never down here — Alessio 16. 12.)
 */
export function TutorFundStreifen({ ansicht }: Plaetze["inhalt"]) {
  const s = useSyncExternalStore(tutorFund.abonniere, tutorFund.zustand, tutorFund.zustand);
  if (!s || s.art !== "frage") return null;
  if (ansicht !== "tutor" && ansicht !== "dateien" && ansicht !== "heute") return null;

  return (
    <div className="tutor-fund" data-testid="tutor-fund-frage" data-art="frage" role="region" aria-label="Antwort des Tutors">
      <div className="tutor-fund-kopf">
        <span className="tutor-fund-frage">Du: „{s.frage}“</span>
        <button type="button" className="tutor-fund-zu" aria-label="Schließen" title="Schließen" onClick={tutorFund.leere}>
          ×
        </button>
      </div>
      <p className="tutor-fund-text">{s.antwort}</p>
      <div className="tutor-fund-aktionen">
        {s.aktionen.map((a) => (
          <button key={a.label} type="button" className={a.primaer ? "primaer" : undefined} onClick={a.onClick}>
            {a.label}
          </button>
        ))}
      </div>
    </div>
  );
}

fuelle("inhalt", TutorFundStreifen, -5);
