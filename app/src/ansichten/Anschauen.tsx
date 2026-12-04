import { useState } from "react";
import { anschauenZeigen, type AnschauenEintrag } from "../api";
import { datumText } from "./faecher-darstellung";

interface Props {
  eintraege: readonly AnschauenEintrag[];
}

/** The tafeln and applets of one topic (ANSCHAUEN-LISTE); a click opens one in the tutor window. */
export function AnschauenListe({ eintraege }: Props) {
  const [fehler, setFehler] = useState<string | null>(null);
  return (
    <ul className="thema-aufgaben anschauen-liste">
      {eintraege.map((e) => (
        <li key={`${e.art}:${e.ziel}`} data-anschauen={e.ziel}>
          <span className="anschauen-art">{e.art === "tafel" ? "Tafel" : "Applet"}</span>
          {e.kaputt ? (
            <span>{e.titel}</span>
          ) : (
            <button
              className="verweis"
              title="Im Tutor-Fenster zeigen"
              onClick={() => {
                setFehler(null);
                anschauenZeigen(e.art, e.ziel).catch((f) => setFehler(String(f)));
              }}
            >
              {e.titel}
            </button>
          )}
          {e.datum && <span className="klein gedaempft">{datumText(e.datum)}</span>}
          {e.kaputt && <span className="klein gedaempft">Lässt sich nicht öffnen: {e.kaputt}</span>}
        </li>
      ))}
      {fehler && (
        <li className="klein fehler" role="alert">
          {fehler}
        </li>
      )}
    </ul>
  );
}
