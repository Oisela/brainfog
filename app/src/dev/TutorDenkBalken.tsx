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
 * Quiet, unobtrusive `ⓘ Tutor-Kontext` pill in the top-right corner of `.hauptbereich`
 * (never floating over HansLeiste / the bottom tutor input!). Expands on click to show what the
 * tutor figured out and quick variant/jump switches.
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
      <div className={`dev-denk-balken${offen ? " offen" : ""}`} role="status">
        <div className="dev-denk-zeile">
          <button
            type="button"
            className="dev-denk-btn"
            aria-expanded={offen}
            title={`${workflowTitel} · ${schrittTitel}`}
            onClick={() => setOffen((v) => !v)}
          >
            ⓘ {denken.phase} ({schrittNr}/{schrittGesamt}) {offen ? "▴" : "▾"}
          </button>
          <div className="dev-denk-knoepfe">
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
        {offen && (
          <>
            <p className="dev-denk-kurz">{denken.kurz}</p>
            {gefuellt.length > 0 && (
              <dl className="dev-denk-details">
                {gefuellt.map(([label, wert]) => (
                  <div key={label} className="dev-denk-punkt">
                    <dt>{label}</dt>
                    <dd>{wert}</dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        )}
      </div>
    </aside>,
    ziel,
  );
}
