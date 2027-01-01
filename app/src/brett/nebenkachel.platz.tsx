import { fuelle, type Plaetze } from "../design/steckplatz";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useVerlauf, type BrettEreignis } from "./api";
import "./nebenkachel.css";

// KW4: a tile beside the lesson carries its number and, for his question, his words above it, so
// later one sees where it got stuck. Number and words come from the core's `wb_nebenkachel`.
// KW9b: a fetched old tile (`sorte: erinnerung`) says so and from which day it is.

export type Nebenkachel = { kachel: string; nummer: string; text?: string; erinnerung?: { am?: string } };

/** `2026-12-03` as „3. 12.“; anything else is left out. */
export function tagKurz(am: unknown): string | undefined {
  const m = typeof am === "string" ? /^\d{4}-(\d{2})-(\d{2})$/.exec(am) : null;
  return m ? `${Number(m[2])}. ${Number(m[1])}.` : undefined;
}

/** The side tiles of the log, the newest per tile. */
export function nebenkacheln(verlauf: BrettEreignis[]): Nebenkachel[] {
  const je = new Map<string, Nebenkachel>();
  for (const e of verlauf) {
    if (e.art !== "wb_nebenkachel" || typeof e.kachel !== "string" || typeof e.nummer !== "string") continue;
    je.set(e.kachel, {
      kachel: e.kachel,
      nummer: e.nummer,
      text: typeof e.text === "string" ? e.text : undefined,
      ...(e.sorte === "erinnerung" ? { erinnerung: { am: tagKurz(e.am) } } : {}),
    });
  }
  return [...je.values()];
}

export function NebenkachelKopf({ stand, kisten }: Plaetze["ebene"]) {
  const [sprache] = useAppSprache();
  const liste = nebenkacheln(useVerlauf(stand.id));
  return (
    <>
      {liste.map((n) => {
        const k = kisten.get(n.kachel);
        return k ? (
          <div
            key={n.kachel}
            className={n.erinnerung ? "nebenkachel-kopf erinnerung" : "nebenkachel-kopf"}
            style={{ left: k.x, top: k.y, width: k.b }}
          >
            <b>{n.nummer}</b>
            {n.erinnerung && (
              <span>
                {uebersetze(
                  sprache,
                  `Erinnerung${n.erinnerung.am ? `, vom ${n.erinnerung.am}` : ""}`,
                  `Reminder${n.erinnerung.am ? `, from ${n.erinnerung.am}` : ""}`,
                )}
              </span>
            )}
            {n.text && <span>{sprache === "en" ? `"${n.text}"` : `„${n.text}“`}</span>}
          </div>
        ) : null;
      })}
    </>
  );
}

fuelle("ebene", NebenkachelKopf);
