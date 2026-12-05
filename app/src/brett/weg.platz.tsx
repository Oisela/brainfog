import type { Kiste } from "./geometrie";
import { EINHEIT } from "./geometrie";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { abKachel, restNeu, usePlanStand } from "./lektion";
import { bezug, kennung } from "./stand";
import { ueberarbeite } from "./api";
import { legeVor, sendeAnTutor } from "../tutor/anfrage";
import { useState } from "react";
import { zeigeBlockQuelle } from "./pdf-leiste";
import type { PlanPunkt } from "../../../typen/PlanPunkt";
import type { Quelle } from "../../../typen/Quelle";
import "./weg.css";

// KW2: a lesson of big tiles shows as a way. The core (KW1, `plan::stand`) says per step its
// number, main tile, state and place; here it is only drawn: number and line from tile to tile,
// a dashed placeholder for a step to come, a paler tile that was there before, and the mark
// „prüfungsrelevant“ when the core counts the topic as often asked (KW10). KW7b: in an exercise
// the theory of the part (`plan.theorie`, one or two tiles beside the sheet) shows the same way,
// without the menu; a laid tile already wears its number (a1) above it (`nebenkachel.platz`).

type Punkt = {
  nummer: number;
  titel: string;
  zustand: string;
  kiste: Kiste;
  liegt: boolean;
  quelle?: Quelle;
  relevant: boolean;
  hauptkachel?: string;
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
        hauptkachel: w.hauptkachel,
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
  const [fehler, setFehler] = useState<{ nummer: number; text: string } | null>(null);
  const uebung = plan?.ablauf === "uebung";
  if (!plan || (plan.ablauf !== "lektion" && !uebung)) return null;
  // KW3: every big tile, at any time, also once the lesson ended. The core moves the lesson.
  const tu = (nummer: number, f: () => Promise<void>) => () => {
    setFehler(null);
    f().catch((e) => setFehler({ nummer, text: String(e) }));
  };
  const menue = (p: Punkt) => {
    const el = stand.elemente.find((e) => e.id === p.hauptkachel);
    const rest = !!plan.abschnitte && (plan.abspiel_bis == null || p.nummer - 1 < plan.abspiel_bis);
    return (
      <div className="weg-menue" style={{ left: p.kiste.x + p.kiste.b, top: p.kiste.y + p.kiste.h + 4 }}>
        <button type="button" onClick={tu(p.nummer, () => abKachel(stand.id, p.nummer, false))}>
          Von hier weiter
        </button>
        <button
          type="button"
          onClick={() => {
            // KU1 for any tile: it blurs while the tutor redraws it.
            if (sendeAnTutor({ aktion: "weiter", text: `Zeichne Kachel ${p.nummer} bitte neu, anders erklärt.` }) && p.hauptkachel) void ueberarbeite(stand.id, p.hauptkachel);
            else setFehler({ nummer: p.nummer, text: "Der Tutor ist gerade nicht offen." });
          }}
        >
          Überarbeiten
        </button>
        {el && (
          <button type="button" onClick={() => legeVor(bezug(el), kennung(el))}>
            Frage dazu
          </button>
        )}
        {rest && (
          <button type="button" onClick={tu(p.nummer, () => restNeu(stand.id, p.nummer))}>
            Rest neu bauen
          </button>
        )}
        {fehler?.nummer === p.nummer && <span className="gedaempft klein">{fehler.text}</span>}
      </div>
    );
  };
  const punkte = wegPunkte(uebung ? (plan.theorie ?? []) : plan.schritte, kisten);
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
            {!(uebung && p.liegt) && (
              <span
                className="weg-nummer"
                data-zustand={p.zustand}
                style={{ left: x, top: y }}
                aria-label={`Punkt ${uebung ? p.titel : p.nummer}`}
              >
                {uebung ? p.titel : p.nummer}
              </span>
            )}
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
            {p.liegt && !uebung && menue(p)}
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
