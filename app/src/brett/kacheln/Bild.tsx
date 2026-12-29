import { useState, type CSSProperties } from "react";
import type { BrettElement } from "../../../../typen/BrettElement";
import { useBildUrl } from "../../bild/Abbildung";
import { BildDialog, bildKlasse } from "../../bild/BildDialog";
import { dateiname } from "../../bild/bild";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { werkzeug } from "../werkzeug";
import "./bild.css";

type BildEl = Extract<BrettElement, { art: "bild" }>;

/** Tile `bild` (0.7, I4): a picture from `anhang/`, whole in its box; double-click opens lightbox (#2450). */
export function BildKachel({ el, style }: { el: BildEl; style: CSSProperties }) {
  const [sprache] = useAppSprache();
  const lage = useBildUrl(el.pfad);
  const [gross, setGross] = useState(false);
  const name = dateiname(el.pfad);
  const alt = el.text ?? name;
  return (
    <div
      className="brett-el brett-bild"
      data-id={el.id}
      style={style}
      onDoubleClick={(e) => {
        if (werkzeug.wahl() !== "schieben" || lage.art !== "da") return;
        e.stopPropagation();
        setGross(true);
      }}
    >
      {lage.art === "da" ? (
        <img className={bildKlasse(el.pfad)} src={lage.url} alt={alt} draggable={false} />
      ) : (
        <span className="gedaempft">
          {lage.art === "laedt"
            ? uebersetze(sprache, "Bild lädt …", "Loading image …")
            : uebersetze(sprache, `Bild fehlt: ${name}`, `Image missing: ${name}`)}
        </span>
      )}
      {gross && lage.art === "da" && (
        <BildDialog url={lage.url} alt={alt} klasse={bildKlasse(el.pfad)} onSchliessen={() => setGross(false)} />
      )}
    </div>
  );
}
