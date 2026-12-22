import type { CSSProperties } from "react";
import { lektionFenster } from "../brett/lektion";

export interface PruefbilanzEl {
  art: "pruefbilanz";
  id: string;
  probe_id: string;
  pruefung_id?: string;
  titel?: string;
  x: number;
  y: number;
  b: number;
  h: number;
}

export interface BilanzAufgabe {
  nr: string;
  titel?: string | null;
  erreicht: number;
  max: number;
  hinweis?: string | null;
}

export interface PruefbilanzKachelProps {
  /** Board element data when rendered on the whiteboard (`karten.tsx`). */
  el?: PruefbilanzEl;
  style?: CSSProperties;
  titel?: string;
  cortex?: string | null;
  aufgaben?: BilanzAufgabe[];
  minuten?: number | null;
  onAufgabeZerlegen?: (nr: string) => void;
}

/**
 * Productive board tile (`art: "pruefbilanz"`, WF3):
 * Displays total score, safe percentage bar (never NaN at 0 points),
 * per-task breakdown and direct `Aufgabe N zerlegen` jump to WF2 (Übung).
 */
export function PruefbilanzKachel({
  el,
  style,
  titel,
  cortex,
  aufgaben = [],
  minuten,
  onAufgabeZerlegen,
}: PruefbilanzKachelProps) {
  const aktiverTitel = titel ?? el?.titel ?? "Prüfungsbilanz";
  const maxGesamt = aufgaben.reduce((sum, a) => sum + (Number.isFinite(a.max) ? Math.max(0, a.max) : 0), 0);
  const erreichtGesamt = aufgaben.reduce(
    (sum, a) => sum + (Number.isFinite(a.erreicht) ? Math.max(0, a.erreicht) : 0),
    0,
  );
  const prozent = maxGesamt > 0 ? Math.round((erreichtGesamt / maxGesamt) * 100) : 0;

  function zerlegen(nr: string) {
    if (onAufgabeZerlegen) {
      onAufgabeZerlegen(nr);
      return;
    }
    lektionFenster.oeffne({
      uebung: true,
      cortex: cortex ?? undefined,
      aufgabe: nr,
    });
  }

  const klassen = el ? "brett-el pruef-kachel pruefbilanz-kachel" : "pruef-kachel pruefbilanz-kachel";

  return (
    <section
      className={klassen}
      data-id={el?.id}
      data-testid="pruefbilanz-kachel"
      style={style}
      aria-label={aktiverTitel}
    >
      <header className="pruef-kachel-kopf">
        <h2 className="pruef-kachel-titel">{aktiverTitel}</h2>
        {minuten != null && Number.isFinite(minuten) && (
          <span className="gedaempft klein">{Math.round(minuten)} min</span>
        )}
      </header>

      <div className="pruefbilanz-gesamt" data-testid="pruefbilanz-gesamt">
        <div className="pruefbilanz-zahlen">
          <strong>
            {erreichtGesamt} / {maxGesamt} Punkte
          </strong>
          <span className="mono">{prozent} %</span>
        </div>
        <div className="pruefbilanz-balken" role="progressbar" aria-valuenow={prozent} aria-valuemin={0} aria-valuemax={100}>
          <div className="pruefbilanz-fuellung" style={{ width: `${Math.min(100, Math.max(0, prozent))}%` }} />
        </div>
      </div>

      {aufgaben.length === 0 ? (
        <p className="gedaempft klein">
          Auswertung bereit{el?.probe_id ? ` (Probe ${el.probe_id})` : ""}.
        </p>
      ) : (
        <ul className="pruefbilanz-liste">
          {aufgaben.map((a) => {
            const schwach = a.max > 0 && a.erreicht < a.max;
            return (
              <li key={a.nr} className="pruefbilanz-zeile">
                <div className="pruefbilanz-zeile-kopf">
                  <span>
                    <strong className="mono">A{a.nr}</strong>
                    {a.titel ? ` · ${a.titel}` : ""}
                  </span>
                  <span className="mono">
                    {a.erreicht} / {a.max} P
                  </span>
                </div>
                {a.hinweis && <p className="gedaempft klein">{a.hinweis}</p>}
                {schwach && (
                  <button
                    type="button"
                    className="pruef-kopf-knopf"
                    title={`Aufgabe ${a.nr} in Workflow 2 (Übung) Schritt für Schritt zerlegen`}
                    aria-label={`Aufgabe ${a.nr} zerlegen`}
                    onClick={() => zerlegen(a.nr)}
                  >
                    Aufgabe {a.nr} zerlegen
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
