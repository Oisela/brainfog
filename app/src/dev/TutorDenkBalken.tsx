import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

export interface DenkAktion {
  label: string;
  aktiv?: boolean;
  onClick: () => void;
}

/** Structured snapshot of what the tutor/assembler has just figured out for the active workflow step. */
export interface TutorDenken {
  phase: string;
  kurz: string;
  defaultOffen?: boolean;
  vorwissen?: string;
  wiederholen?: string;
  notation?: string;
  quellen?: string;
  dahinter?: string;
  aktionen?: DenkAktion[];
}

/**
 * Visible tutor-thinking info bar (Alessio, 16. 12. 2026): shows live what the tutor/assembler
 * checked and figured out ("Ich habe herausgefunden: Vorwissen, Wiederholung, Notation, Quellen")
 * plus quick-switch actions (input choice, jump between endings), anchored safely above the bottom
 * tutor bar inside `.hauptbereich` so it never overlaps `.wb-kopf`, `.spiel-pruefkopf` or the dev bar.
 */
export function TutorDenkBalken({
  workflowTitel,
  schrittId,
  schrittNr,
  schrittGesamt,
  schrittTitel,
  denken,
  kannZurueck,
  onZurueck,
  onWeiter,
  onSchliessen,
}: {
  workflowTitel: string;
  schrittId: string;
  schrittNr: number;
  schrittGesamt: number;
  schrittTitel: string;
  denken: TutorDenken;
  kannZurueck: boolean;
  onZurueck: () => void;
  onWeiter: () => void;
  onSchliessen: () => void;
}) {
  const [offen, setOffen] = useState(Boolean(denken.defaultOffen));
  const [aktivAktion, setAktivAktion] = useState<string | null>(null);

  useEffect(() => {
    setOffen(Boolean(denken.defaultOffen));
    setAktivAktion(denken.aktionen?.find((a) => a.aktiv)?.label ?? null);
  }, [schrittId, denken.defaultOffen]);

  if (typeof document === "undefined") return null;

  const punkte: [label: string, wert: string | undefined][] = [
    ["Vorwissen", denken.vorwissen],
    ["Wiederholen", denken.wiederholen],
    ["Notation", denken.notation],
    ["Quellen", denken.quellen],
    ["Dahinter", denken.dahinter],
  ];
  const gefuellt = punkte.filter(([, w]) => Boolean(w));
  const ziel = document.querySelector<HTMLElement>(".hauptbereich") ?? document.body;

  return createPortal(
    <aside className="dev-denk-huelle" aria-label="Tutor-Denkprozess">
      <div className="dev-denk-balken" role="status">
        {offen && gefuellt.length > 0 && (
          <dl className="dev-denk-details">
            {gefuellt.map(([label, wert]) => (
              <div key={label} className="dev-denk-punkt">
                <dt>{label}</dt>
                <dd>{wert}</dd>
              </div>
            ))}
          </dl>
        )}
        {denken.aktionen && denken.aktionen.length > 0 && (
          <div className="dev-denk-aktionen" role="group" aria-label="Varianten und Rücksprünge">
            {denken.aktionen.map((a) => (
              <button
                key={a.label}
                type="button"
                className="dev-denk-btn"
                aria-pressed={aktivAktion === a.label}
                onClick={() => {
                  setAktivAktion(a.label);
                  a.onClick();
                }}
              >
                {a.label}
              </button>
            ))}
          </div>
        )}
        <div className="dev-denk-zeile">
          <span className="dev-denk-phase">{denken.phase}</span>
          <span className="dev-denk-text" title={`${workflowTitel} · ${schrittTitel}`}>
            <strong>{schrittNr}/{schrittGesamt}</strong> {denken.kurz}
          </span>
          <div className="dev-denk-knoepfe">
            {gefuellt.length > 0 && (
              <button
                type="button"
                className="dev-denk-btn"
                aria-expanded={offen}
                onClick={() => setOffen((v) => !v)}
              >
                ⓘ {offen ? "Weniger" : "Details"}
              </button>
            )}
            <button type="button" className="dev-denk-btn" disabled={!kannZurueck} aria-label="Vorheriger Schritt" onClick={onZurueck}>
              ◀
            </button>
            <button type="button" className="dev-denk-btn primaer" onClick={onWeiter}>
              {schrittNr < schrittGesamt ? "Weiter ▶" : "Fertig ✓"}
            </button>
            <button type="button" className="dev-denk-btn" aria-label="Info-Balken schließen" title="Schließen" onClick={onSchliessen}>
              ×
            </button>
          </div>
        </div>
      </div>
    </aside>,
    ziel,
  );
}
