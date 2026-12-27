import { useEffect, useRef, useState, type FormEvent } from "react";
import { SymbolBild } from "../design/SymbolBild";
import {
  DIAGNOSE_CHIPS,
  aktualisiereDiagnoseFreitext,
  speichereDiagnose,
  uebernimmAlsCortexRegel,
  type DiagnoseArt,
  type DiagnoseEintrag,
} from "./didaktikFeedback";
import "./didaktik-feedback.css";

interface Props {
  nachrichtId: string;
  nachrichtText: string;
  phase?: string | null;
  modus?: string | null;
  brettId?: string | null;
  cortex?: string | null;
}

function fehlerText(e: unknown, fallback: string): string {
  if (typeof e === "string" && e.trim()) return e;
  if (e instanceof Error && e.message.trim()) return e.message;
  return fallback;
}

/** Subtle 1-click diagnostic feedback trigger attached to a finished tutor message. */
export function DiagnoseFeedback(props: Props) {
  return <DiagnoseFeedbackInhalt key={props.nachrichtId} {...props} />;
}

function DiagnoseFeedbackInhalt({
  nachrichtId,
  nachrichtText,
  phase = null,
  modus = null,
  brettId = null,
  cortex = null,
}: Props) {
  const [offen, setOffen] = useState(false);
  const [eintrag, setEintrag] = useState<DiagnoseEintrag | null>(null);
  const [freitext, setFreitext] = useState("");
  const [regelStatus, setRegelStatus] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const laufRef = useRef(0);

  useEffect(() => () => {
    laufRef.current += 1;
  }, []);

  async function waehleChip(art: DiagnoseArt) {
    const lauf = ++laufRef.current;
    setFehler(null);
    setRegelStatus(null);
    try {
      const neu = await speichereDiagnose({
        art,
        freitext: freitext.trim() || null,
        nachricht_id: nachrichtId,
        nachricht_text: nachrichtText,
        phase,
        modus,
        brett_id: brettId,
        cortex,
      });
      if (laufRef.current === lauf) setEintrag(neu);
    } catch (e) {
      if (laufRef.current === lauf) setFehler(fehlerText(e, "Rückmeldung konnte nicht gespeichert werden."));
    }
  }

  async function ergaenzeFreitext(e: FormEvent) {
    e.preventDefault();
    if (!eintrag) return;
    const lauf = ++laufRef.current;
    setFehler(null);
    try {
      const aktualisiert = await aktualisiereDiagnoseFreitext(eintrag.id, freitext);
      if (laufRef.current === lauf) setEintrag(aktualisiert);
    } catch (err) {
      if (laufRef.current === lauf) setFehler(fehlerText(err, "Notiz konnte nicht gespeichert werden."));
    }
  }

  async function merkeAlsRegel() {
    if (!eintrag) return;
    const lauf = ++laufRef.current;
    setFehler(null);
    try {
      const aktualisiert = await uebernimmAlsCortexRegel(eintrag.id);
      if (laufRef.current === lauf) {
        setEintrag(aktualisiert);
        setRegelStatus("Als Cortex-Lernregel gespeichert.");
      }
    } catch (e) {
      if (laufRef.current === lauf) {
        setFehler(fehlerText(e, "Lernregel konnte nicht gespeichert werden."));
      }
    }
  }

  return (
    <div className="df-bereich">
      <div className="df-ausloeser-zeile">
        <button
          type="button"
          className="df-ausloeser"
          data-testid="diagnose-oeffnen"
          data-gesetzt={eintrag ? "true" : undefined}
          aria-expanded={offen}
          aria-label="Hakt etwas?"
          title={eintrag ? `Rückmeldung: ${eintrag.label}` : "Rückmeldung zu dieser Tutor-Antwort geben"}
          onClick={() => setOffen((v) => !v)}
        >
          <SymbolBild name="feedback" groesse={15} />
          <span>{eintrag ? eintrag.label : "Hakt etwas?"}</span>
        </button>
      </div>
      {offen && (
        <div
          className="df-panel"
          data-testid="diagnose-panel"
          role="group"
          aria-label="Rückmeldung zur Tutor-Antwort"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setOffen(false);
            }
          }}
        >
          <div className="df-chips">
            {DIAGNOSE_CHIPS.map((chip) => (
              <button
                key={chip.art}
                type="button"
                className="df-chip"
                data-diagnose={chip.art}
                aria-pressed={eintrag?.art === chip.art}
                onClick={() => void waehleChip(chip.art)}
              >
                {chip.label}
              </button>
            ))}
          </div>
          <form className="df-form" data-testid="diagnose-form" onSubmit={(e) => void ergaenzeFreitext(e)}>
            <input
              type="text"
              className="df-freitext"
              data-testid="diagnose-freitext"
              aria-label="Kurzer Hinweis (optional)"
              placeholder="Optional: kurzer Hinweis …"
              value={freitext}
              onChange={(e) => setFreitext(e.target.value)}
            />
            {eintrag && (
              <button type="submit" className="df-speichern">
                Notiz speichern
              </button>
            )}
          </form>
          {fehler && (
            <p className="df-rueckmeldung df-fehler" role="alert" data-testid="diagnose-fehler">
              {fehler}
            </p>
          )}
          {eintrag && (
            <p className="df-rueckmeldung" role="status" data-testid="diagnose-rueckmeldung">
              <span>{eintrag.steuersignal ? `Nächster Zug: ${eintrag.steuersignal}` : "Gespeichert."}</span>
              {eintrag.cortex && !eintrag.als_regel_uebernommen && (
                <button type="button" className="df-regel-knopf" onClick={() => void merkeAlsRegel()}>
                  Als Lernregel merken
                </button>
              )}
              {!eintrag.cortex && <span>Als Lernregel-Kandidat vorgemerkt.</span>}
              {regelStatus && <span>{regelStatus}</span>}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
