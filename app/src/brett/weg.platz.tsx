import type { Kiste } from "./geometrie";
import { EINHEIT } from "./geometrie";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { usePlanStand } from "./lektion";
import { zeigeBlockQuelle } from "./pdf-leiste";
import type { PlanPunkt } from "../../../typen/PlanPunkt";
import type { Quelle } from "../../../typen/Quelle";
import "./weg.css";

// KW2: a lesson of big tiles shows as a way. The core (KW1, `plan::stand`) says per step its
// number, main tile, state and place; here it is only drawn: number and line from tile to tile,
// a dashed placeholder for a step to come, a paler tile that was there before, and the mark
// „prüfungsrelevant“ when the core counts the topic as often asked (KW10).

type Punkt = {
  nummer: number;
  titel: string;
  zustand: string;
  kiste: Kiste;
  liegt: boolean;
  quelle?: Quelle;
  relevant: boolean;
};

/** The steps of the way with the box each takes: the measured one of its main tile, else the room the core keeps. */
export function wegPunkte(
  schritte: PlanPunkt[],
  kisten: Map<string, Kiste>,
): Punkt[] {
  return schritte.flatMap((s) => {
    const w = s.weg;
    if (!w) return [];
    const gemessen = w.hauptkachel ? kisten.get(w.hauptkachel) : undefined;
    const [x, y, b, h] = w.platz.map((z) => z * EINHEIT);
    return [
      {
        nummer: w.nummer,
        titel: s.titel,
        zustand: w.zustand,
        kiste: gemessen ?? { x, y, b, h },
        liegt: !!gemessen,
        quelle: w.quelle,
        relevant: !!w.pruefungsrelevant,
      },
    ];
  });
}

/** „Skriptum S. 41“: the place in the script in a few words. */
export const skriptZeile = (q: Quelle): string | null =>
  q.seite
    ? `Skriptum S. ${q.seite}`
    : q.abschnitt
      ? `Skriptum: ${q.abschnitt}`
      : null;

export function Weg({ stand, kisten }: Plaetze["ebene"]) {
  const plan = usePlanStand(stand.id);
  if (plan?.ablauf !== "lektion") return null;
  const punkte = wegPunkte(plan.schritte, kisten);
  if (!punkte.length) return null;
  return (
    <>
      <svg className="weg-linien" aria-hidden="true">
        {punkte.slice(1).map((p, i) => {
          const a = punkte[i].kiste;
          return (
            <line
              key={p.nummer}
              x1={a.x + a.b / 2}
              y1={a.y + a.h}
              x2={p.kiste.x + p.kiste.b / 2}
              y2={p.kiste.y}
              data-kommt={p.liegt ? undefined : ""}
            />
          );
        })}
      </svg>
      {punkte.map((p) => {
        const { x, y, b, h } = p.kiste;
        const zeile = p.quelle && skriptZeile(p.quelle);
        return (
          <div key={p.nummer}>
            {!p.liegt && (
              <div
                className="weg-platzhalter"
                style={{ left: x, top: y, width: b, height: h }}
              >
                <span>{p.titel}</span>
              </div>
            )}
            {p.liegt && p.zustand === "war_dran" && (
              <div
                className="weg-blass"
                style={{ left: x, top: y, width: b, height: h }}
              />
            )}
            <span
              className="weg-nummer"
              data-zustand={p.zustand}
              style={{ left: x, top: y }}
              aria-label={`Punkt ${p.nummer}`}
            >
              {p.nummer}
            </span>
            {p.liegt && p.zustand === "war_dran" && (
              <span className="weg-marke" style={{ left: x + b, top: y }}>
                war schon dran
              </span>
            )}
            {p.liegt && p.relevant && (
              <span className="weg-pruefung" style={{ left: x + 20, top: y }}>
                prüfungsrelevant
              </span>
            )}
            {p.liegt && zeile && (
              <button
                type="button"
                className="weg-skript"
                style={{ left: x, top: y + h + 4 }}
                onClick={() => void zeigeBlockQuelle(p.quelle!)}
              >
                {zeile}
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}

fuelle("ebene", Weg);
