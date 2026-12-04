import { useEffect, useState } from "react";
import { tauriBrettApi, type BrettEreignis } from "./api";
import { gespielteBloecke } from "./BrettAbspielen";
import { Gestrichen, striche } from "./Zeichen";
import { fuelle, type Plaetze } from "../design/steckplatz";

/**
 * The strokes of the board's blocks that stay (0.7, A2), in the layer above the tiles. The log is
 * read again only when the shell says it grew, like `BrettFenster` does.
 */
function GestrichenImVerlauf({ stand, kisten }: Plaetze["ebene"]) {
  const [verlauf, setVerlauf] = useState<BrettEreignis[]>([]);
  const [takt, setTakt] = useState(0);
  useEffect(() => {
    let aus = false;
    let weg: (() => void) | undefined;
    tauriBrettApi.beiVerlauf(() => setTakt((t) => t + 1)).then(
      (w) => (aus ? w() : (weg = w)),
      () => {},
    );
    return () => {
      aus = true;
      weg?.();
    };
  }, []);
  useEffect(() => {
    let aus = false;
    // Without the log (outside the app) nothing is struck; the board shows anyway.
    tauriBrettApi.verlauf(stand.id).then(
      (v) => aus || setVerlauf(v),
      () => aus || setVerlauf([]),
    );
    return () => {
      aus = true;
    };
  }, [stand.id, takt]);
  // Read with every render on purpose: BrettAbspielen renders the board anew with each played step.
  return <Gestrichen zeiger={striche(verlauf, gespielteBloecke)} kisten={kisten} elemente={stand.elemente} />;
}

fuelle("ebene", GestrichenImVerlauf);
