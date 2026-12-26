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
import type { WegPunkt } from "../../../typen/WegPunkt";
import type { Zwischenschritt } from "../../../typen/Zwischenschritt";
import type { Quelle } from "../../../typen/Quelle";
import "./weg.css";

// KW2: a lesson of big tiles shows as a way. The core (KW1, `plan::stand`) says per step its
// number, main tile, state and place; here it is only drawn: number and line from tile to tile,
// a dashed placeholder for a step to come, a paler tile that was there before, and the mark
// „prüfungsrelevant“ when the core counts the topic as often asked (KW10). KW7b: in an exercise
// the theory of the part (`plan.theorie`, one or two tiles beside the sheet) shows the same way,
// without the menu; a laid tile already wears its number (a1) above it (`nebenkachel.platz`).

type Punkt = {
  /** „2“, or in a chapter „2.1“ (KW5b). */
  nummer: string;
  /** The step (chapter) it belongs to: the line only runs inside one. */
  kapitel: number;
  titel: string;
  zustand: string;
  kiste: Kiste;
  liegt: boolean;
  quelle?: Quelle;
  relevant: boolean;
  hauptkachel?: string;
  /** LK5: a step the tutor put in between; its number is „3+1“. */
  eingefuegt?: boolean;
};

/** The steps of the way with the box each takes: the measured one of its main tile, else the room the core keeps. */
export function wegPunkte(
  schritte: PlanPunkt[],
  kisten: Map<string, Kiste>,
  zwischen: Zwischenschritt[] = [],
): Punkt[] {
  const box = (w: WegPunkt) => {
    const gemessen = w.hauptkachel ? kisten.get(w.hauptkachel) : undefined;
    const [x, y, b, h] = w.platz.map((z) => z * EINHEIT);
    return { kiste: gemessen ?? { x, y, b, h }, liegt: !!gemessen };
  };
  return schritte.flatMap((s, kapitel) => {
    // A chapter (KW5b): its sections are the tiles, one column; else the step is the tile.
    const abschnitte = s.teile.filter((t) => t.weg);
    const liste = abschnitte.length ? abschnitte : [s];
    return liste.flatMap((p, i) => {
      const w = p.weg;
      if (!w) return [];
      const kopf = i === 0 ? s.weg : undefined;
      const spalte = abschnitte.length ? kapitel : -1;
      const punkt = {
        nummer: w.nummer,
        kapitel: spalte,
        titel: p.titel,
        zustand: w.zustand,
        ...box(w),
        quelle: w.quelle ?? kopf?.quelle,
        relevant: !!(w.pruefungsrelevant || kopf?.pruefungsrelevant),
        hauptkachel: w.hauptkachel,
      };
      const dazwischen = zwischen
        .filter((z) => z.nach === kapitel + 1 && z.abschnitt === (abschnitte.length ? i + 1 : undefined))
        .map((z) => ({
          nummer: z.weg.nummer,
          kapitel: spalte,
          titel: z.titel,
          zustand: z.weg.zustand,
          ...box(z.weg),
          relevant: false,
          hauptkachel: z.weg.hauptkachel,
          eingefuegt: true,
        }));
      return [punkt, ...dazwischen];
    });
  });
}

/**
 * T6l: a placeholder that a laid tile covers by at least half is not drawn: its title would lie
 * on the filled tile (the core keeps the room by the plan, the tile may lie there already).
 */
export function bedeckt(k: Kiste, kisten: Iterable<Kiste>): boolean {
  const flaeche = k.b * k.h;
  if (flaeche <= 0) return false;
  for (const o of kisten) {
    const b = Math.min(k.x + k.b, o.x + o.b) - Math.max(k.x, o.x);
    const h = Math.min(k.y + k.h, o.y + o.h) - Math.max(k.y, o.y);
    if (b > 0 && h > 0 && b * h >= flaeche / 2) return true;
  }
  return false;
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
  const [fehler, setFehler] = useState<{ nummer: string; text: string } | null>(null);
  const uebung = plan?.ablauf === "uebung";
  if (!plan || (plan.ablauf !== "lektion" && !uebung)) return null;
  // KW3: every big tile, at any time, also once the lesson ended. The core moves the lesson.
  const tu = (nummer: string, f: () => Promise<void>) => () => {
    setFehler(null);
    f().catch((e) => setFehler({ nummer, text: String(e) }));
  };
  // The step the core moves: „2.1“ is section 1 of chapter 2, and the lesson goes on after it.
  const menue = (p: Punkt) => {
    const [n, abschnitt] = p.nummer.split(".").map((z) => Number.parseInt(z, 10));
    const el = stand.elemente.find((e) => e.id === p.hauptkachel);
    const rest = !!plan.abschnitte && (plan.abspiel_bis == null || n - 1 < plan.abspiel_bis);
    return (
      <div className="weg-menue" style={{ left: p.kiste.x + p.kiste.b, top: p.kiste.y + p.kiste.h + 4 }}>
        {/* LK5: a step put in has no place in the plan to go on from. */}
        {!p.eingefuegt && (
          <button type="button" onClick={tu(p.nummer, () => abKachel(stand.id, n, true, undefined, abschnitt))}>
            Von hier weiter
          </button>
        )}
        {/* T6l: in the menu row, not below the tile's left corner, where the next tile's number sits. */}
        {skript(p)}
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
        {rest && !p.eingefuegt && (
          <button type="button" onClick={tu(p.nummer, () => restNeu(stand.id, n, abschnitt))}>
            Rest neu bauen
          </button>
        )}
        {fehler?.nummer === p.nummer && <span className="gedaempft klein">{fehler.text}</span>}
      </div>
    );
  };
  const skript = (p: Punkt) => {
    const zeile = p.quelle && skriptZeile(p.quelle);
    return (
      zeile && (
        <button type="button" className="weg-skript" onClick={() => void zeigeBlockQuelle(p.quelle!, true)}>
          {zeile}
        </button>
      )
    );
  };
  const punkte = wegPunkte(uebung ? (plan.theorie ?? []) : plan.schritte, kisten, uebung ? [] : plan.zwischen);
  if (!punkte.length) return null;
  return (
    <>
      <svg className="weg-linien" aria-hidden="true">
        {punkte.slice(1).map((p, i) => {
          // The columns of chapters stand side by side: no line from one to the next.
          if (punkte[i].kapitel !== p.kapitel) return null;
          const a = punkte[i].kiste;
          const b = p.kiste;
          const [x1, y1, x2, y2] =
            b.x >= a.x + a.b - 1
              ? [a.x + a.b, a.y + a.h / 2, b.x, b.y + b.h / 2]
              : a.x >= b.x + b.b - 1
                ? [a.x, a.y + a.h / 2, b.x + b.b, b.y + b.h / 2]
                : a.y >= b.y + b.h - 1
                  ? [a.x + a.b / 2, a.y, b.x + b.b / 2, b.y + b.h]
                  : [a.x + a.b / 2, a.y + a.h, b.x + b.b / 2, b.y];
          return (
            <line
              key={p.nummer}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              data-kommt={p.liegt ? undefined : ""}
            />
          );
        })}
      </svg>
      {punkte.map((p) => {
        const { x, y, b, h } = p.kiste;
        return (
          <div key={p.nummer}>
            {!p.liegt && !bedeckt(p.kiste, kisten.values()) && (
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
            {/* UI1: number, title and exam mark in one row above the tile, so no mark lies on
                another or on the tile's corner; in the overview the row grows against the zoom. */}
            <div className="weg-kopf" style={{ left: x, top: y, ["--weg-b" as string]: `${b}px` }}>
              {!(uebung && p.liegt) && (
                <span className="weg-nummer" data-zustand={p.zustand} aria-label={`Punkt ${p.nummer}`}>
                  {p.nummer}
                </span>
              )}
              {p.liegt && !uebung && <span className="weg-titel">{p.titel}</span>}
              {p.liegt && p.eingefuegt && <span className="weg-eingefuegt">eingefügt</span>}
              {p.liegt && p.relevant && <span className="weg-pruefung">prüfungsrelevant</span>}
            </div>
            {p.liegt && p.zustand === "war_dran" && (
              <span className="weg-marke" style={{ left: x + b, top: y }}>
                war schon dran
              </span>
            )}
            {p.liegt && !uebung && menue(p)}
            {p.liegt && uebung && (
              <div className="weg-unten" style={{ left: x, top: y + h + 4 }}>
                {skript(p)}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

fuelle("ebene", Weg);
