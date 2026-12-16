import "./spiel.css";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { neueId, tauriBrettApi } from "../../brett/api";
import { EINHEIT } from "../../brett/geometrie";
import { tutorBrett } from "../../brett/seite";
import { Markdown } from "../../markdown/Markdown";
import { type AbfrageArt, AbfrageKachel, type StandardArt, StandardKachel } from "./KachelStandard";

// DEV: tile kinds the core does not know yet (flash card, exam clock, evaluation), played in the
// places of a real whiteboard. The builder lays an empty place (`kasten`) and notes here what plays
// in it; this layer draws it inside that place, so it moves and zooms with the board.
// shortcut: the content lives in localStorage of this device, a real tile kind is core work for the Main.

/** A laid element: what the tutor puts on the board when asked (solution, correction mark). */
type Liegt = BrettLiegend;

export type Spiel =
  | { art: "karte"; vorne: string; hinten: string }
  | { art: "standard"; was: StandardArt }
  | { art: "abfrage"; was: AbfrageArt }
  /** The bar under an exam task's writing place: its own buttons, its evaluation after hand-in. */
  | { art: "pruefaufgabe"; brett: string; schreibplatz: string; punkte: string; fehlte: string; loesung: Liegt; markierung: Liegt };

/** The exam running on a board: its clock and the whole sheet live in the board's head. */
export type Pruefung = { brett: string; minuten: number; blatt: Liegt };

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
  pruefung(p: Pruefung) {
    pruefung = p;
    abgegeben = false;
    localStorage.setItem(PRUEF_KEY, JSON.stringify(p));
    melde();
  },
};

const PRUEF_KEY = "dev.pruefung";
let pruefung: Pruefung | null = JSON.parse(localStorage.getItem(PRUEF_KEY) ?? "null");
/** Handed in on this device: the bars show their evaluation, help comes back. */
let abgegeben = false;

/** Lays an element for the tutor and returns how to take it away again. */
async function lege(brett: string, el: Liegt): Promise<() => void> {
  const id = neueId();
  // The author goes with the event; lines set their own height.
  const { wer: _w, schritt: _s, ...rein } = el;
  if (["text", "formel", "rechnung"].includes(el.art)) delete (rein as { h?: number }).h;
  await tauriBrettApi.anhaengen(brett, { art: "brett_lege", wer: "tutor", element: { ...rein, id } as BrettLiegend });
  return () => void tauriBrettApi.anhaengen(brett, { art: "brett_weg", wer: "tutor", id });
}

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
  const offen = Object.entries(alle).flatMap(([platz, s]) => {
    const ort = document.querySelector(`.brett-el.brett-kasten[data-id="${platz}"]`);
    return ort ? [{ platz, s, ort }] : [];
  });
  // The exam's head shows while one of its tasks is on screen.
  const kopf = pruefung && offen.some(({ s }) => s.art === "pruefaufgabe" && s.brett === pruefung?.brett) && document.querySelector(".brett-steuerung");
  return (
    <>
      {offen.map(({ platz, s, ort }) => createPortal(<SpielKachel s={s} />, ort, platz))}
      {kopf && pruefung && createPortal(<PruefKopf p={pruefung} />, kopf, "pruefkopf")}
    </>
  );
}

// The played tile fills its frame below the frame's name: one frame, the name is its header.
const IM_PLATZ = { inset: `${4 * EINHEIT}px 0 0` };

function SpielKachel({ s }: { s: Spiel }) {
  if (s.art === "karte") return <Karte vorne={s.vorne} hinten={s.hinten} />;
  if (s.art === "standard") return <StandardKachel was={s.was} />;
  if (s.art === "abfrage") return <AbfrageKachel was={s.was} />;
  return <PruefAufgabe {...s} />;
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

/** Clock, whole sheet and hand-in in the board's head: the one main action of the exam view. */
function PruefKopf({ p }: { p: Pruefung }) {
  const [rest, setRest] = useState(p.minuten * 60);
  const [pause, setPause] = useState(false);
  const [blatt, setBlatt] = useState<null | (() => void)>(null);
  useEffect(() => {
    document.body.classList.toggle("dev-pruefung-laeuft", !abgegeben);
    return () => document.body.classList.remove("dev-pruefung-laeuft");
  });
  useEffect(() => {
    if (pause || abgegeben) return;
    const t = window.setInterval(() => setRest((r) => Math.max(0, r - 1)), 1000);
    return () => window.clearInterval(t);
  }, [pause]);
  const zeit = `${String(Math.floor(rest / 60)).padStart(2, "0")}:${String(rest % 60).padStart(2, "0")}`;
  return (
    <span className="spiel-pruefkopf">
      <button type="button" title={pause ? "Weiter" : "Pause"} disabled={abgegeben} onClick={() => setPause((x) => !x)}>
        <span className="spiel-uhr-zeit">{abgegeben ? "abgegeben" : zeit}</span>
      </button>
      <button
        type="button"
        onClick={async () => {
          if (blatt) return (blatt(), setBlatt(null));
          const weg = await lege(p.brett, p.blatt);
          setBlatt(() => weg);
        }}>
        {blatt ? "Blatt zu" : "Ganzes Blatt"}
      </button>
      {!abgegeben && (
        <button
          type="button"
          className="primaer"
          onClick={() => {
            abgegeben = true;
            melde();
          }}>
          Abgeben
        </button>
      )}
    </span>
  );
}

/** One task's own buttons: the solution only after an own try, a correction of what he wrote. */
function PruefAufgabe({ brett, schreibplatz, punkte, fehlte, loesung, markierung }: Extract<Spiel, { art: "pruefaufgabe" }>) {
  const [versucht, setVersucht] = useState(false);
  const [offen, setOffen] = useState<null | (() => void)>(null);
  const [korrigiert, setKorrigiert] = useState<null | (() => void)>(null);
  // shortcut: a touch of the writing place counts as a try; the real tile asks the board for his strokes.
  useEffect(() => {
    const an = (e: PointerEvent) => {
      const r = document.querySelector(`.brett-kasten[data-id="${schreibplatz}"]`)?.getBoundingClientRect();
      if (r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) setVersucht(true);
    };
    document.addEventListener("pointerdown", an, true);
    return () => document.removeEventListener("pointerdown", an, true);
  }, [schreibplatz]);
  const umschalten = (jetzt: null | (() => void), setze: (f: null | (() => void)) => void, el: Liegt) => async () => {
    if (jetzt) return (jetzt(), setze(null));
    const weg = await lege(brett, el);
    setze(() => weg);
  };
  if (abgegeben)
    return (
      <div className="spiel-kachel spiel-leiste" style={IM_PLATZ}>
        <strong>{punkte}</strong>
        <span className="spiel-leiste-text">
          <Markdown text={fehlte} />
        </span>
        <button type="button" className="primaer" onClick={() => tutorBrett.setze({ art: "brett", brett, titel: "Übung" })}>
          Aufgabe zerlegen
        </button>
      </div>
    );
  return (
    <div className="spiel-kachel spiel-leiste" style={IM_PLATZ}>
      <span className="spiel-leiste-text gedaempft">{versucht ? "Selbst rechnen und Lösung ansehen, oder korrigieren lassen." : "Erst selbst versuchen: schreib in den Platz darüber."}</span>
      <button type="button" disabled={!versucht} onClick={umschalten(offen, setOffen, loesung)}>
        {offen ? "Lösung zu" : "Lösung anschauen"}
      </button>
      <button type="button" disabled={!versucht} onClick={umschalten(korrigiert, setKorrigiert, markierung)}>
        {korrigiert ? "Markierung weg" : "Korrigieren lassen"}
      </button>
    </div>
  );
}
