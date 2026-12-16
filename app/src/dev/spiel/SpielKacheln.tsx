import "./spiel.css";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { EINHEIT } from "../../brett/geometrie";
import { Markdown } from "../../markdown/Markdown";
import { type AbfrageArt, AbfrageKachel, Mc, type McDaten, Rahmen, type StandardArt, StandardKachel } from "./KachelStandard";
import { KachelPopup, kachelPopup } from "./KachelPopup";
import { PruefBlatt, PruefKopf, PruefRand } from "./Pruefung";

// DEV: tile kinds the core does not know yet (flash card, tile standard, exam sheet and margin), played in the
// places of a real whiteboard. The builder lays an empty place (`kasten`) and notes here what plays
// in it; this layer draws it inside that place, so it moves and zooms with the board.
// shortcut: the content lives in localStorage of this device, a real tile kind is core work for the Main.

export type Spiel =
  | { art: "karte"; vorne: string; hinten: string }
  | { art: "standard"; was: StandardArt }
  /** A multiple choice from the tutor's data only; the fixed parts are the app's. */
  | { art: "mc"; titel: string; d: McDaten }
  | { art: "abfrage"; was: AbfrageArt }
  /** A tile of the tile standard with free text (the tutor's words, a summary, a guiding question). */
  | { art: "info"; kind: string; titel: string; text: string; knopf?: string; popup?: "einstieg" | "gehirn" }
  /** Unified outer tile frame for a real calculation + side formulas inside a fixed Matrix cell. */
  | { art: "rechenrahmen"; titel: string }
  /** The exam's or in-app exercise's answer sheet (`uebung: true` hides the mock-exam head bar). */
  | { art: "pruefblatt"; uebung?: boolean }
  | { art: "pruefrand" };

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
};

// Uncovering (Alessio 16. 12.): the tiles of a raster carry letters A, B, C, so the tutor can say
// "schau dir B an"; what is not on yet is blurred until he takes it or Alessio clicks it.
// shortcut: kept in memory only, a dev board is laid anew when opened; the real rule is core work.
let marken: Record<string, { buchstabe: string; verdeckt: boolean }> = {};
export const aufdecken = {
  setze(id: string, buchstabe: string, verdeckt: boolean) {
    marken = { ...marken, [id]: { buchstabe, verdeckt } };
    for (const h of hoerer) h();
  },
  auf(id: string) {
    if (marken[id]?.verdeckt) aufdecken.setze(id, marken[id].buchstabe, false);
  },
};

export function SpielKacheln() {
  const abo = (h: () => void) => (hoerer.add(h), () => void hoerer.delete(h));
  const alle = useSyncExternalStore(abo, () => spiele);
  const m = useSyncExternalStore(abo, () => marken);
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
  // The exam's head shows ONLY on a mock exam sheet, never on an exercise's in-app A4 sheet.
  const kopf = offen.some(({ s }) => s.art === "pruefblatt" && !s.uebung) && document.querySelector(".brett-steuerung")?.closest(".brett");
  const markiert = Object.entries(m).flatMap(([id, mk]) => {
    const ort = document.querySelector(`.brett-el[data-id="${id}"]`);
    return ort ? [{ id, mk, ort }] : [];
  });
  return (
    <>
      {offen.map(({ platz, s, ort }) => createPortal(<SpielKachel s={s} />, ort, platz))}
      {markiert.map(({ id, mk, ort }) =>
        createPortal(
          <>
            {mk.verdeckt && (
              <button type="button" className="spiel-verdeckt" onClick={() => aufdecken.auf(id)}>
                Klick zum Aufdecken
              </button>
            )}
            <span className="spiel-buchstabe">{mk.buchstabe}</span>
          </>,
          ort,
          `mk-${id}`,
        ),
      )}
      {kopf && createPortal(<PruefKopf />, kopf, "pruefkopf")}
      <KachelPopup />
    </>
  );
}

// The played tile fills its frame below the frame's name: one frame, the name is its header.
const IM_PLATZ = { inset: `${4 * EINHEIT}px 0 0` };

function SpielKachel({ s }: { s: Spiel }) {
  if (s.art === "karte") return <Karte vorne={s.vorne} hinten={s.hinten} />;
  if (s.art === "standard") return <StandardKachel was={s.was} />;
  if (s.art === "mc") return <Mc d={s.d} titel={s.titel} />;
  if (s.art === "abfrage") return <AbfrageKachel was={s.was} />;
  if (s.art === "info")
    return (
      <Rahmen
        art={s.kind}
        titel={s.titel}
        fuss={
          s.knopf ? (
            <button type="button" onClick={() => s.popup && kachelPopup.oeffne(s.popup)}>
              {s.knopf}
            </button>
          ) : undefined
        }
      >
        <Markdown text={s.text} />
      </Rahmen>
    );
  if (s.art === "rechenrahmen")
    return (
      <div className="spiel-rechenrahmen">
        <span className="spiel-rechenrahmen-kopf">Rechnung · {s.titel}</span>
      </div>
    );
  if (s.art === "pruefblatt") return <PruefBlatt uebung={s.uebung} />;
  return <PruefRand />;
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

