import { Fragment, useLayoutEffect, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { KACHEL_ZEIGEN } from "./geometrie";
import { Steckplatz } from "../design/steckplatz";
import { useStatusPlatz } from "../layout/statusPlatz";
import type { PlanStand } from "../../../typen/PlanStand";
import "./lektion.css";

/** Semantic step colors (0.8, A1; v0.8.md): blue, violet, ochre, clay — never green (reserved for "allein"). */
const SCHRITT_FARBEN = [
  ["--farbe-aufgabe", "--farbe-aufgabe-soft"],
  ["--farbe-skript", "--farbe-skript-soft"],
  ["--farbe-hilfe", "--farbe-hilfe-soft"],
  ["--farbe-formel", "--farbe-formel-soft"],
] as const;

const farbe = (i: number) => {
  const [c, s] = SCHRITT_FARBEN[i % SCHRITT_FARBEN.length];
  return { "--c": `var(${c})`, "--s": `var(${s})` } as CSSProperties;
};

/** "Schritt 2 von 5: Überlagerung", for the reader and the tooltip. */
function wo(s: PlanStand): string {
  // An exercise counts tasks and their parts (0.7, A7).
  const [gross, mehr, klein] = s.ablauf === "uebung" ? ["Aufgabe", "Aufgaben", "Teilaufgabe"] : ["Schritt", "Schritte", "Teil"];
  const i = s.schritte.findIndex((p) => p.stand === "aktuell");
  if (s.fertig) return `Alle ${mehr} fertig`;
  if (i < 0) return `${s.schritte.length} ${mehr}, noch nicht begonnen`;
  const p = s.schritte[i];
  const t = p.teile.findIndex((x) => x.stand === "aktuell");
  return `${gross} ${i + 1} von ${s.schritte.length}: ${p.titel}${t >= 0 ? `, ${klein} ${t + 1} von ${p.teile.length}` : ""}`;
}

/**
 * The top bar of a lesson or exercise (0.8, A1; entwurf/v0.8/ablaeufe): left where he is (title
 * and Cortex), middle the tasks or steps in semantic colors (done, current with its parts, open),
 * right the `marke` slot for status chips ("Anfang allein", "Hilfe 1", …). A done or current step
 * with tiles is a button: the board shows its tiles again, the plan stays where it is (issue 1173).
 */
export function PunkteUebersicht({
  stand,
  titel,
  cortex,
  brett,
}: {
  stand: PlanStand;
  titel?: string | null;
  cortex?: string | null;
  brett?: string | null;
}) {
  const ziel = useStatusPlatz();
  const leiste = useRef<HTMLDivElement>(null);

  // If the bar wraps on a narrow window (800 × 600), push `.tutor-whiteboard` down by its real height.
  useLayoutEffect(() => {
    const el = leiste.current;
    const seite = el?.parentElement;
    if (!el || !seite) return;
    const setze = () => {
      if (el.offsetHeight > 0) seite.style.setProperty("--plan-h", `${el.offsetHeight}px`);
    };
    setze();
    const beobachter = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(setze);
    beobachter?.observe(el);
    return () => {
      beobachter?.disconnect();
      seite.style.removeProperty("--plan-h");
    };
  }, []);

  const name = titel?.trim() || (stand.ablauf === "uebung" ? "Übung" : "Lektion");
  return (
    <div className="plan-uebersicht" ref={leiste} role="group" aria-label={wo(stand)} title={wo(stand)} data-testid="plan-uebersicht">
      <span className="plan-ort" title={cortex ? `${name} · ${cortex}` : name}>
        <span className="plan-titel">{name}</span>
        {cortex && <span className="plan-cortex">{cortex}</span>}
      </span>
      <div className="plan-schritte">
        {stand.schritte.map((p, j) => {
          const inhalt =
            p.stand === "besucht" ? (
              "✓"
            ) : (
              <>
                <span>{j + 1}</span>
                {p.stand === "aktuell" && p.teile.map((t, k) => <i key={k} className={`plan-teil ${t.stand}`} title={t.titel} />)}
              </>
            );
          const kacheln = p.stand === "kommend" ? [] : (p.kacheln ?? []);
          if (kacheln.length === 0)
            return (
              <span key={j} className={`plan-schritt ${p.stand}`} style={farbe(j)} title={p.titel}>
                {inhalt}
              </span>
            );
          return (
            <button
              key={j}
              type="button"
              className={`plan-schritt ${p.stand}`}
              style={farbe(j)}
              title={`${p.titel}: auf dem Brett zeigen`}
              aria-label={`${j + 1}. ${p.titel}: auf dem Brett zeigen`}
              onClick={() => document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: kacheln }))}
            >
              {inhalt}
            </button>
          );
        })}
      </div>
      {/* In the header's status bar when there is one (SL1); in the bar of the exercise without. */}
      {ziel ? (
        createPortal(<Steckplatz platz="marke" brett={brett ?? null} stand={stand} />, ziel)
      ) : (
        <div className="plan-marken">
          <Steckplatz platz="marke" brett={brett ?? null} stand={stand} />
        </div>
      )}
    </div>
  );
}

/**
 * The dots of a big topic in free mode (0.7, A5; "Frei"): in the tutor window, one per step, filled
 * up to the step now. No overview at the top in free mode.
 */
export function PunkteFrei({ stand }: { stand: PlanStand }) {
  return (
    <span className="plan-frei" role="img" aria-label={wo(stand)} title={wo(stand)} data-testid="plan-frei">
      {stand.schritte.map((p, j) => (
        <Fragment key={j}>
          {j > 0 && <i />}
          <span className={p.stand === "kommend" ? "plan-punkt" : "plan-punkt voll"} />
        </Fragment>
      ))}
    </span>
  );
}
