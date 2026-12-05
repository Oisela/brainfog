import { useEffect, useState, useSyncExternalStore } from "react";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { Haken } from "../design/Tinte";
import { KACHEL_ZEIGEN } from "./geometrie";
import { halten } from "./halten";
import { planDran, planWeiter } from "./lektion";
import "./halten.css";

/** The reserved place in world pixels: big enough for an explanation tile, below what he saw last. */
export const RAHMEN = { b: 420, h: 200, abstand: 32 };

/** `m:ss` since the round began. */
const dauer = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * BG1: the dashed frame on the board while the tutor prepares something bigger. It says that he
 * can leave, and once ready it holds „Start“: only then does the tutor explain. An error shows with „Nochmal“.
 */
export function HaltenRahmen({ stand, kisten }: Plaetze["ebene"]) {
  const h = useSyncExternalStore(halten.abonniere, halten.zustand);
  const [, tick] = useState(0);
  const laeuft = h?.brett === stand.id && h.art === "laeuft";
  useEffect(() => {
    if (!laeuft) return;
    const uhr = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(uhr);
  }, [laeuft]);
  // Below the tile laid last, where he looks; an empty board starts at the top left.
  const bei = [...stand.elemente].reverse().find((e) => kisten.has(e.id))?.id;
  const da = h?.brett === stand.id;
  // From the status bar: the view glides to the tile the frame lies under.
  useEffect(() => {
    if (da && bei && halten.nimmZeigen()) document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: bei }));
  });
  if (!da || !h) return null;
  const letzte = bei ? kisten.get(bei) : undefined;
  const ort = letzte ? { left: letzte.x, top: letzte.y + letzte.h + RAHMEN.abstand } : { left: 0, top: 0 };
  return (
    <div className="halten-rahmen" data-art={h.art} data-testid="halten-rahmen" style={{ ...ort, width: RAHMEN.b, minHeight: RAHMEN.h }}>
      {h.art === "laeuft" && (
        <>
          <span className="dreht" aria-hidden="true" />
          <strong role="status">Der Tutor bereitet das vor ({dauer(Date.now() - h.seit)})</strong>
          <span>Du kannst weggehen, ich sage Bescheid.</span>
        </>
      )}
      {h.art === "fertig" && (
        <>
          <strong role="status">
            <Haken /> Fertig vorbereitet
          </strong>
          <button type="button" className="primaer" onClick={() => halten.start()}>
            Start
          </button>
        </>
      )}
      {h.art === "fehler" && (
        <>
          <strong role="status">Die Vorbereitung ist abgebrochen.</strong>
          <span>{h.fehler}</span>
          <button
            type="button"
            // A plan asks its dot again by itself (`planWeiter` remembers the failed round).
            onClick={() => halten.nochmal(planDran(h.brett) ? () => void planWeiter(h.brett).catch(() => {}) : undefined)}
          >
            Nochmal
          </button>
        </>
      )}
    </div>
  );
}

fuelle("ebene", HaltenRahmen);
