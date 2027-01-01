import { useRef, useState, type CSSProperties } from "react";
import { lektionFenster } from "../brett/lektion";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { starteGezielteNachuebung, type NachuebungZiel } from "./api";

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
  thema?: string | null;
  erreicht: number;
  max: number;
  hinweis?: string | null;
}

export interface PruefbilanzKachelProps {
  /** Board element data when rendered on the whiteboard (`karten.tsx`). */
  el?: PruefbilanzEl;
  style?: CSSProperties;
  titel?: string;
  probeId?: string | null;
  cortex?: string | null;
  aufgaben?: BilanzAufgabe[];
  minuten?: number | null;
  onAufgabeZerlegen?: (nr: string) => void;
  onGezieltNachueben?: (ziel: NachuebungZiel) => void | Promise<void>;
  onNachuebungGestartet?: () => void;
}

function themaFuerAufgabe(a: BilanzAufgabe, sprache: AppSprache): string {
  return (a.thema ?? a.titel ?? "").trim() || uebersetze(sprache, `Aufgabe ${a.nr}`, `Task ${a.nr}`);
}

/**
 * Productive board tile (`art: "pruefbilanz"`, WF3):
 * Displays total score, safe percentage bar (never NaN at 0 points),
 * per-task breakdown, direct `Gezielt nachüben` start for weak topics,
 * and `Aufgabe N zerlegen` jump to WF2 (Übung).
 */
export function PruefbilanzKachel({
  el,
  style,
  titel,
  probeId,
  cortex,
  aufgaben = [],
  minuten,
  onAufgabeZerlegen,
  onGezieltNachueben,
  onNachuebungGestartet,
}: PruefbilanzKachelProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [laeuftNr, setLaeuftNr] = useState<string | null>(null);
  const [nachuebungFehler, setNachuebungFehler] = useState<string | null>(null);
  const laeuftRef = useRef(false);

  const aktiverTitel = titel ?? el?.titel ?? t("Prüfungsbilanz", "Exam summary");
  const aktiveProbeId = probeId ?? el?.probe_id ?? null;
  const maxGesamt = aufgaben.reduce((sum, a) => sum + (Number.isFinite(a.max) ? Math.max(0, a.max) : 0), 0);
  const erreichtGesamt = aufgaben.reduce(
    (sum, a) => sum + (Number.isFinite(a.erreicht) ? Math.max(0, a.erreicht) : 0),
    0,
  );
  const prozent = maxGesamt > 0 ? Math.round((erreichtGesamt / maxGesamt) * 100) : 0;
  const hatLuecken = aufgaben.some((a) => a.max > 0 && a.erreicht < a.max);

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

  async function gezieltNachueben(a: BilanzAufgabe) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuftNr(a.nr);
    setNachuebungFehler(null);
    const ziel: NachuebungZiel = {
      thema: themaFuerAufgabe(a, sprache),
      aufgabe: a.nr,
      probeId: aktiveProbeId,
      cortex: cortex ?? null,
    };
    try {
      if (onGezieltNachueben) {
        await onGezieltNachueben(ziel);
      } else {
        await starteGezielteNachuebung(ziel);
        onNachuebungGestartet?.();
      }
    } catch (e) {
      setNachuebungFehler(e instanceof Error ? e.message : String(e));
    } finally {
      laeuftRef.current = false;
      setLaeuftNr(null);
    }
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
            {erreichtGesamt} / {maxGesamt} {t("Punkte", "points")}
          </strong>
          <span className="mono">{prozent} %</span>
        </div>
        <div className="pruefbilanz-balken" role="progressbar" aria-valuenow={prozent} aria-valuemin={0} aria-valuemax={100}>
          <div className="pruefbilanz-fuellung" style={{ width: `${Math.min(100, Math.max(0, prozent))}%` }} />
        </div>
      </div>

      {nachuebungFehler && (
        <div className="pruefung-fehler-box" role="alert" data-testid="pruefbilanz-nachuebung-fehler">
          <span>{nachuebungFehler}</span>
        </div>
      )}

      {aufgaben.length === 0 ? (
        <p className="gedaempft klein">
          {t("Auswertung bereit", "Evaluation ready")}
          {el?.probe_id ? t(` (Probe ${el.probe_id})`, ` (mock ${el.probe_id})`) : ""}.
        </p>
      ) : (
        <>
          {maxGesamt > 0 && !hatLuecken && (
            <p className="gedaempft klein" data-testid="pruefbilanz-keine-luecken">
              {t("Alle Aufgaben sitzen — keine Nachübung nötig.", "All tasks mastered — no follow-up practice needed.")}
            </p>
          )}
          <ul className="pruefbilanz-liste">
            {aufgaben.map((a) => {
              const schwach = a.max > 0 && a.erreicht < a.max;
              const thema = themaFuerAufgabe(a, sprache);
              const zeigtThema = Boolean(a.thema && a.thema.trim() && a.thema.trim() !== (a.titel ?? "").trim());
              return (
                <li key={a.nr} className="pruefbilanz-zeile">
                  <div className="pruefbilanz-zeile-kopf">
                    <span>
                      <strong className="mono">{t(`A${a.nr}`, `T${a.nr}`)}</strong>
                      {a.titel ? ` · ${a.titel}` : ""}
                    </span>
                    <span className="mono">
                      {a.erreicht} / {a.max} {t("P", "pts")}
                    </span>
                  </div>
                  {zeigtThema && <span className="gedaempft klein">{t("Thema:", "Topic:")} {a.thema}</span>}
                  {a.hinweis && <p className="gedaempft klein">{a.hinweis}</p>}
                  {schwach && (
                    <div className="pruefbilanz-aktionen">
                      <button
                        type="button"
                        className="pruef-kopf-knopf aktiv"
                        data-testid={`pruefbilanz-nachueben-${a.nr}`}
                        aria-label={t(`Gezielt nachüben: ${thema}`, `Targeted practice: ${thema}`)}
                        disabled={laeuftNr !== null}
                        onClick={() => void gezieltNachueben(a)}
                      >
                        {laeuftNr === a.nr ? t("Startet …", "Starting …") : t("Gezielt nachüben", "Targeted practice")}
                      </button>
                      <button
                        type="button"
                        className="pruef-kopf-knopf"
                        aria-label={t(`Aufgabe ${a.nr} zerlegen`, `Break down task ${a.nr}`)}
                        onClick={() => zerlegen(a.nr)}
                      >
                        {t(`Aufgabe ${a.nr} zerlegen`, `Break down task ${a.nr}`)}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
