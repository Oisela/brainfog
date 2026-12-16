import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { BrettStand } from "../../../../typen/BrettStand";
import { tauriBrettApi } from "../../brett/api";
import { Miniatur } from "../../brett/kacheln/Whiteboard";
import { tutorBrett } from "../../brett/seite";
import { LatexArbeitsplatz } from "../../schreiben/latex/LatexArbeitsplatz";
import { PROTOKOLL_QUELLE } from "./bretter";
import { LatexSeite } from "./WhiteboardRaster";

// DEV: the LaTeX workplace over the real whiteboard. It zooms out of a tile of the open board (the
// PDF tile, else the board's middle) and shows that very board beside it on demand.

type Lage = { von: DOMRect; stand: BrettStand | null } | null;
let lage: Lage = null;
const hoerer = new Set<() => void>();
const setze = (l: Lage) => {
  lage = l;
  for (const h of hoerer) h();
};

/** Opens the workplace from the first PDF tile of the open whiteboard. */
export async function oeffneLatexEcht() {
  const brett = document.querySelector<HTMLElement>(".brett");
  const kachel = brett?.querySelector<HTMLElement>(".brett-pdf") ?? brett;
  if (!kachel) return;
  const id = tutorBrett.zustand()?.brett;
  const stand = id ? await tauriBrettApi.lesen(id).catch(() => null) : null;
  setze({ von: kachel.getBoundingClientRect(), stand });
}

export function LatexEcht() {
  const l = useSyncExternalStore(
    (h) => (hoerer.add(h), () => hoerer.delete(h)),
    () => lage,
  );
  const [quelle, setQuelle] = useState(PROTOKOLL_QUELLE);
  const [platz, setPlatz] = useState<DOMRect | null>(null);
  useEffect(() => setPlatz(l ? (document.querySelector(".brett")?.getBoundingClientRect() ?? null) : null), [l]);
  if (!l || !platz) return null;
  return createPortal(
    <div style={{ position: "fixed", left: platz.left, top: platz.top, width: platz.width, height: platz.height, zIndex: "var(--z-vollbild)" }}>
      <LatexArbeitsplatz
        titel="Protokoll 1 · Michelson-Interferometer"
        quelle={quelle}
        aendern={setQuelle}
        vorschau={<LatexSeite tex={quelle} />}
        status="übersetzt vor 1 s · 1 Seite"
        von={l.von}
        zu={() => setze(null)}
        whiteboard={l.stand ? <Miniatur stand={l.stand} /> : undefined}
      />
    </div>,
    document.body,
  );
}
