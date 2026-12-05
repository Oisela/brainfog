import { fuelle, type Plaetze } from "../design/steckplatz";
import { useVerlauf, type BrettEreignis } from "./api";
import "./nebenkachel.css";

// KW4: a tile beside the lesson carries its number and, for his question, his words above it, so
// later one sees where it got stuck. Number and words come from the core's `wb_nebenkachel`.

export type Nebenkachel = { kachel: string; nummer: string; text?: string };

/** The side tiles of the log, the newest per tile. */
export function nebenkacheln(verlauf: BrettEreignis[]): Nebenkachel[] {
  const je = new Map<string, Nebenkachel>();
  for (const e of verlauf) {
    if (e.art !== "wb_nebenkachel" || typeof e.kachel !== "string" || typeof e.nummer !== "string") continue;
    je.set(e.kachel, { kachel: e.kachel, nummer: e.nummer, text: typeof e.text === "string" ? e.text : undefined });
  }
  return [...je.values()];
}

export function NebenkachelKopf({ stand, kisten }: Plaetze["ebene"]) {
  const liste = nebenkacheln(useVerlauf(stand.id));
  return (
    <>
      {liste.map((n) => {
        const k = kisten.get(n.kachel);
        return k ? (
          <div key={n.kachel} className="nebenkachel-kopf" style={{ left: k.x, top: k.y, width: k.b }}>
            <b>{n.nummer}</b>
            {n.text && <span>„{n.text}“</span>}
          </div>
        ) : null;
      })}
    </>
  );
}

fuelle("ebene", NebenkachelKopf);
