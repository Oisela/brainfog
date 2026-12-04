import type { CSSProperties } from "react";
import type { BrettElement } from "../../../../typen/BrettElement";
import { useBildUrl } from "../../bild/Abbildung";
import { bildKlasse } from "../../bild/BildDialog";
import { dateiname } from "../../bild/bild";
import "./bild.css";

type BildEl = Extract<BrettElement, { art: "bild" }>;

/** Tile `bild` (0.7, I4): a picture from `anhang/`, whole in its box; a missing file names itself. */
export function BildKachel({ el, style }: { el: BildEl; style: CSSProperties }) {
  const lage = useBildUrl(el.pfad);
  const name = dateiname(el.pfad);
  return (
    <div className="brett-el brett-bild" data-id={el.id} style={style}>
      {lage.art === "da" ? (
        <img className={bildKlasse(el.pfad)} src={lage.url} alt={el.text ?? name} draggable={false} />
      ) : (
        <span className="gedaempft">{lage.art === "laedt" ? "Bild lädt …" : `Bild fehlt: ${name}`}</span>
      )}
    </div>
  );
}
