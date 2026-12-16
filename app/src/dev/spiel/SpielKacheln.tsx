import "./spiel.css";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { EINHEIT } from "../../brett/geometrie";
import { tutorBrett } from "../../brett/seite";
import { Markdown } from "../../markdown/Markdown";

// DEV: tile kinds the core does not know yet (flash card, exam clock, evaluation), played in the
// places of a real whiteboard. The builder lays an empty place (`kasten`) and notes here what plays
// in it; this layer draws it inside that place, so it moves and zooms with the board.
// shortcut: the content lives in localStorage of this device, a real tile kind is core work for the Main.

export type Spiel =
  | { art: "karte"; vorne: string; hinten: string }
  | { art: "uhr"; minuten: number; brett: string }
  | { art: "auswertung"; aufgabe: string; punkte: string; fehlte: string; uebung: string };

const KEY = "dev.spielkacheln";
let spiele: Record<string, Spiel> = JSON.parse(localStorage.getItem(KEY) ?? "{}");
const hoerer = new Set<() => void>();
const melde = () => {
  localStorage.setItem(KEY, JSON.stringify(spiele));
  for (const h of hoerer) h();
};

export const spielKacheln = {
  setze(platz: string, s: Spiel) {
    spiele = { ...spiele, [platz]: s };
    melde();
  },
  /** Called with the board's evaluation once the exam is handed in. */
  abgabe: null as null | ((brett: string) => void),
};

/** Exam state of this device: running clock and help off until hand-in. */
let laeuft = false;
const setzeLaeuft = (an: boolean) => {
  laeuft = an;
  document.body.classList.toggle("dev-pruefung-laeuft", an);
  for (const h of hoerer) h();
};

export function SpielKacheln() {
  const alle = useSyncExternalStore(
    (h) => (hoerer.add(h), () => hoerer.delete(h)),
    () => spiele,
  );
  // The places come and go with the board's drawing: look again whenever the DOM changes.
  const [, neu] = useState(0);
  useEffect(() => {
    let t = 0;
    const mo = new MutationObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(() => neu((x) => x + 1), 100);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return (
    <>
      {Object.entries(alle).map(([platz, s]) => {
        const ort = document.querySelector(`.brett-el.brett-kasten[data-id="${platz}"]`);
        return ort ? createPortal(<SpielKachel s={s} />, ort, platz) : null;
      })}
    </>
  );
}

// Where a tile sits in its place, as the builder lays real tiles (frame 1 unit, room for the name 6).
const IM_PLATZ = { inset: `${6 * EINHEIT}px ${EINHEIT}px ${EINHEIT}px` };

function SpielKachel({ s }: { s: Spiel }) {
  if (s.art === "karte") return <Karte vorne={s.vorne} hinten={s.hinten} />;
  if (s.art === "uhr") return <Uhr minuten={s.minuten} brett={s.brett} />;
  return <Auswertung {...s} />;
}

function Karte({ vorne, hinten }: { vorne: string; hinten: string }) {
  const [gedreht, setGedreht] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="spiel-kachel" style={IM_PLATZ}>
      <div className="spiel-kachel-inhalt">
        <Markdown text={vorne} />
        {gedreht && (
          <div className="spiel-karte-hinten">
            <Markdown text={hinten} />
          </div>
        )}
      </div>
      <div className="brett-frage-optionen spiel-kachel-knoepfe">
        {!gedreht ? (
          <button type="button" onClick={() => setGedreht(true)}>
            Umdrehen
          </button>
        ) : note ? (
          <span className="gedaempft">{note}</span>
        ) : (
          (
            [
              ["Nochmal", "gleich nochmal"],
              ["Schwer", "morgen wieder"],
              ["Gut", "in 3 Tagen wieder"],
              ["Leicht", "in 8 Tagen wieder"],
            ] as const
          ).map(([wort, wann]) => (
            <button key={wort} type="button" onClick={() => setNote(`${wort}: ${wann}`)}>
              {wort}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

function Uhr({ minuten, brett }: { minuten: number; brett: string }) {
  const [rest, setRest] = useState(minuten * 60);
  const [pause, setPause] = useState(false);
  const [ab, setAb] = useState(false);
  useEffect(() => {
    setzeLaeuft(!ab);
    return () => setzeLaeuft(false);
  }, [ab]);
  useEffect(() => {
    if (pause || ab) return;
    const t = window.setInterval(() => setRest((r) => Math.max(0, r - 1)), 1000);
    return () => window.clearInterval(t);
  }, [pause, ab]);
  const mm = String(Math.floor(rest / 60)).padStart(2, "0");
  const ss = String(rest % 60).padStart(2, "0");
  return (
    <div className="spiel-kachel spiel-uhr" style={IM_PLATZ}>
      <div className="spiel-kachel-inhalt">
        <span className="spiel-uhr-zeit">{ab ? "abgegeben" : `${mm}:${ss}`}</span>
        <span className="gedaempft">{ab ? "Auswertung liegt unten" : "Hilfe aus bis zur Abgabe"}</span>
      </div>
      <div className="brett-frage-optionen spiel-kachel-knoepfe">
        {!ab && (
          <>
            <button type="button" onClick={() => setPause((p) => !p)}>
              {pause ? "Weiter" : "Pause"}
            </button>
            <button
              type="button"
              onClick={() => {
                setAb(true);
                spielKacheln.abgabe?.(brett);
              }}>
              Abgeben
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function Auswertung({ aufgabe, punkte, fehlte, uebung }: { aufgabe: string; punkte: string; fehlte: string; uebung: string }) {
  return (
    <div className="spiel-kachel" style={IM_PLATZ}>
      <div className="spiel-kachel-inhalt">
        <strong>
          {aufgabe} · {punkte}
        </strong>
        <Markdown text={fehlte} />
      </div>
      <div className="brett-frage-optionen spiel-kachel-knoepfe">
        <button type="button" onClick={() => tutorBrett.setze({ art: "brett", brett: uebung, titel: "Übung" })}>
          Aufgabe zerlegen
        </button>
      </div>
    </div>
  );
}

export const istLaeuft = () => laeuft;
