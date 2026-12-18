import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ChronikEintrag } from "../../../typen/ChronikEintrag";
import type { ChronikZiel } from "../../../typen/ChronikZiel";
import { gehirnChronik } from "../api";
import { ansichtCache } from "../layout/ansichtCache";
import { VaultContext } from "../vault";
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
  const vaultRoot = useContext(VaultContext)?.vault.root ?? "";
  const cacheKey = `gehirn-chronik:${vaultRoot}`;
  const [liste, setListe] = useState<ChronikEintrag[] | null>(() => ansichtCache.lies<ChronikEintrag[]>(cacheKey) ?? null);
  const [fehler, setFehler] = useState<string | null>(null);
  const letzterKey = useRef(cacheKey);

  useEffect(() => {
    let aktuell = true;
    const gecacht = ansichtCache.lies<ChronikEintrag[]>(cacheKey) ?? null;
    if (letzterKey.current !== cacheKey) {
      letzterKey.current = cacheKey;
      setListe(gecacht);
    }
    setFehler(null);
    const hatStartDaten = gecacht !== null;
    gehirnChronik().then(
      (l) => {
        if (!aktuell) return;
        const { wert } = ansichtCache.speichere(cacheKey, l);
        setListe((alt) => (alt === wert ? alt : wert));
      },
      (e) => {
        if (aktuell && !hatStartDaten) setFehler(String(e));
      },
    );
    return () => {
      aktuell = false;
    };
  }, [cacheKey]);

  const tage = useMemo(() => nachTagen(liste ?? []), [liste]);

  return (
    <div className="gehirn-flaeche chronik" data-testid="gehirn-chronik">
      <div className="chronik-innen">
        <h2>Was ist passiert</h2>
        {fehler && <p className="fehler">{fehler}</p>}
        {!liste && !fehler && <p className="gedaempft">Wird gelesen …</p>}
        {liste?.length === 0 && <p className="gedaempft">Noch ist nichts passiert. Sobald du lernst, steht es hier.</p>}
        {tage.map((t) => (
          <section key={t.tag} className="chronik-tag" aria-label={tagTitel(t.tag, jetzt)}>
            <h3 className="etikett">{tagTitel(t.tag, jetzt)}</h3>
            <ul className="chronik-liste">
              {t.eintraege.map((e, i) => (
                <Zeile key={`${e.t}-${e.art}-${i}`} e={e} onZiel={onZiel} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
