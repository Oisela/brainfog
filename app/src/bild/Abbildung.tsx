import { useContext, useEffect, useMemo, useState } from "react";
import { useFarbschema } from "../lernen/farbschema";
import { Markdown } from "../markdown/Markdown";
import { alsDataUrl, dateiname, lade, tinte } from "./bild";
import { BildDialog, BildKontext, bildKlasse } from "./BildDialog";

export type BildLage = { art: "laedt" } | { art: "da"; url: string } | { art: "fehlt" };

/** Loads an image once per path and follows the theme (SVG ink color) without reloading. */
export function useBildUrl(pfad: string): BildLage {
  const lader = useContext(BildKontext);
  const schema = useFarbschema();
  const [bytes, setBytes] = useState<{ pfad: string; daten: ArrayBuffer | null } | null>(null);
  useEffect(() => {
    let aus = false;
    setBytes((alt) => (alt?.pfad === pfad ? alt : null));
    lade(lader, pfad).then(
      (daten) => !aus && setBytes({ pfad, daten }),
      () => !aus && setBytes({ pfad, daten: null }),
    );
    return () => {
      aus = true;
    };
  }, [lader, pfad]);
  const url = useMemo(
    () => (bytes?.pfad === pfad && bytes.daten ? alsDataUrl(bytes.daten, pfad, tinte()) : null),
    // The theme is not read inside directly; the ink color changes with it.
    [bytes, pfad, schema],
  );
  if (!bytes || bytes.pfad !== pfad) return { art: "laedt" };
  return url ? { art: "da", url } : { art: "fehlt" };
}

interface Props {
  /** `null` while the image is covered at this level (sketch first). */
  pfad: string | null;
  text: string | null;
}

/** A `:::bild` of a step: the image at most as wide as the text column, a click enlarges it. */
export function Abbildung({ pfad, text }: Props) {
  if (pfad === null) {
    return (
      <p className="abbildung-verdeckt gedaempft" data-testid="bild-verdeckt">
        Hier kommt ein Bild. Skizziere es zuerst selbst.
      </p>
    );
  }
  return <SichtbaresBild pfad={pfad} text={text} />;
}

function SichtbaresBild({ pfad, text }: { pfad: string; text: string | null }) {
  const lage = useBildUrl(pfad);
  const [gross, setGross] = useState(false);
  const name = dateiname(pfad);
  const alt = text?.trim() || name;
  return (
    <figure className="abbildung" data-bild={pfad}>
      {lage.art === "da" ? (
        <button className="abbildung-knopf" onClick={() => setGross(true)} title="Vergrößern">
          <img className={`abbildung-bild ${bildKlasse(pfad)}`} src={lage.url} alt={alt} />
        </button>
      ) : lage.art === "laedt" ? (
        <div className="abbildung-platz gedaempft">Bild lädt …</div>
      ) : (
        <div className="abbildung-platz abbildung-fehlt gedaempft" data-testid="bild-fehlt">
          Bild fehlt: <code>{name}</code>
        </div>
      )}
      {text && (
        <figcaption>
          <Markdown text={text} />
        </figcaption>
      )}
      {gross && lage.art === "da" && (
        <BildDialog url={lage.url} alt={alt} klasse={bildKlasse(pfad)} onSchliessen={() => setGross(false)} />
      )}
    </figure>
  );
}
