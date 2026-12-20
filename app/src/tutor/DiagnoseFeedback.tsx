import { useState, type FormEvent } from "react";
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

/** Subtle 1-click diagnostic feedback trigger attached to a finished tutor message. */
export function DiagnoseFeedback({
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

  function waehleChip(art: DiagnoseArt) {
    const neu = speichereDiagnose({
      art,
      freitext: freitext.trim() || null,
      nachrichtId,
      nachrichtText,
      phase,
      modus,
      brettId,
      cortex,
    });
    setEintrag(neu);
    setRegelStatus(null);
  }

  function ergaenzeFreitext(e: FormEvent) {
    e.preventDefault();
    if (!eintrag) return;
    const aktualisiert = aktualisiereDiagnoseFreitext(eintrag.id, freitext);
    if (aktualisiert) setEintrag(aktualisiert);
  }

  async function merkeAlsRegel() {
    if (!eintrag) return;
    const erg = await uebernimmAlsCortexRegel(eintrag);
    if (erg.ok) {
      setEintrag({ ...eintrag, alsRegelUebernommen: true });
      setRegelStatus("Als Cortex-Lernregel gespeichert.");
    } else {
      setRegelStatus(erg.fehler ?? "Lernregel konnte nicht gespeichert werden.");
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
                onClick={() => waehleChip(chip.art)}
              >
                {chip.label}
              </button>
            ))}
          </div>
          <form className="df-form" data-testid="diagnose-form" onSubmit={ergaenzeFreitext}>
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
          {eintrag && (
            <p className="df-rueckmeldung" role="status" data-testid="diagnose-rueckmeldung">
              <span>{`Nächster Zug: ${eintrag.steuersignal}`}</span>
              {eintrag.cortex && !eintrag.alsRegelUebernommen && (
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
