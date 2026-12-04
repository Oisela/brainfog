import { useEffect, useMemo, useState } from "react";
import type { ChronikEintrag } from "../../../typen/ChronikEintrag";
import type { ChronikZiel } from "../../../typen/ChronikZiel";
import { gehirnChronik } from "../api";
import { chronikSatz, nachTagen, tagTitel, uhrzeit } from "./chronik-text";

function Zeile({ e, onZiel }: { e: ChronikEintrag; onZiel: (z: ChronikZiel) => void }) {
  const satz = chronikSatz(e);
  const inhalt = (
    <>
      <span className="chronik-zeit klein gedaempft">{uhrzeit(e.t)}</span>
      <span className="chronik-satz">{satz}</span>
      {e.titel && <span className="chronik-titel klein gedaempft">{e.titel}</span>}
    </>
  );
  return (
    <li>
      {e.ziel.art === "keins" ? (
        <div className="chronik-zeile">{inhalt}</div>
      ) : (
        <button type="button" className="chronik-zeile" onClick={() => onZiel(e.ziel)}>
          {inhalt}
        </button>
      )}
    </li>
  );
}

/**
 * "Was ist passiert": what was done, renewed or added lately. Read anew each time it opens, and
 * everything on it comes from what the vault holds anyway.
 */
export function Chronik({ onZiel, jetzt = new Date() }: { onZiel: (z: ChronikZiel) => void; jetzt?: Date }) {
  const [liste, setListe] = useState<ChronikEintrag[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let aktuell = true;
    gehirnChronik().then(
      (l) => aktuell && setListe(l),
      (e) => aktuell && setFehler(String(e)),
    );
    return () => {
      aktuell = false;
    };
  }, []);

  const tage = useMemo(() => nachTagen(liste ?? []), [liste]);

  return (
    <div className="gehirn-flaeche chronik" data-testid="gehirn-chronik">
      <h2>Was ist passiert</h2>
      {fehler && <p className="fehler">{fehler}</p>}
      {!liste && !fehler && <p className="gedaempft">Wird gelesen …</p>}
      {liste?.length === 0 && <p className="gedaempft">Noch ist nichts passiert. Sobald du lernst, steht es hier.</p>}
      {tage.map((t) => (
        <section key={t.tag} aria-label={tagTitel(t.tag, jetzt)}>
          <h3 className="klein gedaempft">{tagTitel(t.tag, jetzt)}</h3>
          <ul className="chronik-liste">
            {t.eintraege.map((e, i) => (
              <Zeile key={`${e.t}-${e.art}-${i}`} e={e} onZiel={onZiel} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
