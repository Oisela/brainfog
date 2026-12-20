import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Vertrauen } from "../../markdown/render";
import { gesetzt, innen } from "./umformung";
import {
  formelTeilstuecke,
  geschwisterIndizes,
  hineinTeil,
  hinausTeil,
  naechsterTeil,
  startTeilIndex,
  vorigerTeil,
  type FormelTeil,
} from "./navigation";
import "./formel.css";

interface GeladeneTeile {
  tex: string | null;
  teile: FormelTeil[];
  fehler: boolean;
}

const LEER: GeladeneTeile = { tex: null, teile: [], fehler: false };

function teilHtml(latex: string, vertrauen: Vertrauen): string | null {
  return gesetzt("\\displaystyle " + latex, vertrauen);
}

/**
 * Step-by-step navigation over the pieces of one LaTeX formula (0.9, FL3C), backed by
 * `lern_core::formel::formel_teilstuecke` and FS2 German spoken text.
 *
 * When `aktiv={false}` (controlled idle state), it renders only the plain KaTeX formula with zero
 * IPC calls and zero extra markup. In uncontrolled mode (`aktiv` omitted), a subtle hover/focus
 * trigger opens the navigation in place without altering the idle layout.
 */
export function FormelNavigation({
  quelle,
  vertrauen = "keins",
  aktiv,
  onSchliessen,
}: {
  quelle: string;
  vertrauen?: Vertrauen;
  aktiv?: boolean;
  onSchliessen?: () => void;
}) {
  const kontrolliert = aktiv !== undefined;
  const [offen, setOffen] = useState(false);
  const istAktiv = kontrolliert ? aktiv : offen;
  const [geladen, setGeladen] = useState<GeladeneTeile>(LEER);
  const [aktuell, setAktuell] = useState(-1);
  const navRef = useRef<HTMLDivElement>(null);
  const oeffnenRef = useRef<HTMLButtonElement>(null);
  const fokusZurueckRef = useRef(false);

  const tex = innen(quelle) ?? quelle.trim();
  const ruheHtml = useMemo(() => (tex ? teilHtml(tex, vertrauen) : null), [tex, vertrauen]);

  useEffect(() => {
    if (!istAktiv) {
      setGeladen(LEER);
      setAktuell(-1);
      if (fokusZurueckRef.current) {
        fokusZurueckRef.current = false;
        oeffnenRef.current?.focus();
      }
      return;
    }
    if (!tex) {
      setGeladen({ tex, teile: [], fehler: false });
      setAktuell(-1);
      return;
    }
    let abgebrochen = false;
    void formelTeilstuecke(tex)
      .then((teile) => {
        if (abgebrochen) return;
        const liste = Array.isArray(teile) ? teile : [];
        setGeladen({ tex, teile: liste, fehler: false });
        setAktuell(startTeilIndex(liste));
      })
      .catch(() => {
        if (abgebrochen) return;
        setGeladen({ tex, teile: [], fehler: true });
        setAktuell(-1);
      });
    return () => {
      abgebrochen = true;
    };
  }, [istAktiv, tex]);

  useEffect(() => {
    if (istAktiv && geladen.tex === tex && geladen.teile.length > 0) {
      navRef.current?.focus();
    }
  }, [istAktiv, geladen.tex, geladen.teile.length, tex]);

  function schliesse() {
    if (!kontrolliert) {
      fokusZurueckRef.current = true;
      setOffen(false);
    }
    onSchliessen?.();
  }

  function ruheKnoten() {
    if (!tex) return null;
    if (ruheHtml === null) return <span className="brett-formel-kaputt">Diese Formel lässt sich nicht setzen.</span>;
    return <span dangerouslySetInnerHTML={{ __html: ruheHtml }} />;
  }

  if (!istAktiv) {
    if (kontrolliert) return ruheKnoten();
    return (
      <span
        className="formel-nav-anker"
        onDoubleClick={(e) => {
          e.stopPropagation();
          setOffen(true);
        }}
      >
        {ruheKnoten()}
        <button
          ref={oeffnenRef}
          type="button"
          className="formel-nav-oeffnen"
          aria-label="Formel-Teilausdrücke Schritt für Schritt erkunden"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setOffen(true);
          }}
        >
          Teile
        </button>
      </span>
    );
  }

  if (geladen.tex !== tex) {
    return ruheKnoten();
  }
  const teile = geladen.teile;
  const teil = aktuell >= 0 && aktuell < teile.length ? teile[aktuell] : null;
  if (!teil || geladen.fehler) {
    return (
      <div
        ref={navRef}
        className="formel-nav"
        role="region"
        aria-label="Formel-Teilnavigation"
        tabIndex={-1}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            schliesse();
          }
        }}
      >
        {ruheKnoten()}
        <div className="formel-nav-leiste">
          <span className="formel-nav-lesart" role="status">
            Keine Teilausdrücke verfügbar.
          </span>
          {(onSchliessen || !kontrolliert) && (
            <button type="button" aria-label="Teilnavigation schließen" onClick={schliesse}>
              Schließen
            </button>
          )}
        </div>
      </div>
    );
  }

  const geschwister = geschwisterIndizes(teile, aktuell);
  const posNr = Math.max(1, geschwister.indexOf(aktuell) + 1);
  const vorher = vorigerTeil(teile, aktuell);
  const naechster = naechsterTeil(teile, aktuell);
  const tiefer = hineinTeil(teile, aktuell);
  const hoeher = hinausTeil(teile, aktuell);
  const zeigeEbenen = teile.length > 1;
  const lesartText = teil.sprechtext || "Keine Vorlese-Lesart";

  function taste(e: KeyboardEvent<HTMLDivElement>) {
    // Keep navigation keys inside this widget instead of panning or advancing the board.
    e.stopPropagation();
    if (e.key === "ArrowLeft" && vorher !== null) {
      e.preventDefault();
      setAktuell(vorher);
    } else if (e.key === "ArrowRight" && naechster !== null) {
      e.preventDefault();
      setAktuell(naechster);
    } else if (e.key === "ArrowDown" && tiefer !== null) {
      e.preventDefault();
      setAktuell(tiefer);
    } else if (e.key === "ArrowUp" && hoeher !== null) {
      e.preventDefault();
      setAktuell(hoeher);
    } else if (e.key === "Home" && geschwister.length > 0) {
      e.preventDefault();
      setAktuell(geschwister[0]);
    } else if (e.key === "End" && geschwister.length > 0) {
      e.preventDefault();
      setAktuell(geschwister[geschwister.length - 1]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      schliesse();
    }
  }

  return (
    <div
      ref={navRef}
      className="formel-nav"
      role="region"
      aria-label="Formel-Teilnavigation"
      tabIndex={-1}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={taste}
    >
      <div className="formel-nav-glieder">
        {geschwister.map((idx) => {
          const eintrag = teile[idx];
          const istDieser = idx === aktuell;
          const html = teilHtml(eintrag.latex, vertrauen);
          return (
            <button
              key={eintrag.id}
              type="button"
              className={istDieser ? "formel-nav-teil formel-nav-aktiv" : "formel-nav-teil"}
              aria-current={istDieser ? "true" : undefined}
              aria-label={eintrag.sprechtext || eintrag.latex}
              onClick={() => setAktuell(idx)}
            >
              {html === null ? <span>{eintrag.latex}</span> : <span dangerouslySetInnerHTML={{ __html: html }} />}
            </button>
          );
        })}
      </div>
      <div className="formel-nav-lesart" aria-live="polite">
        {posNr} / {geschwister.length} · {lesartText}
      </div>
      <div className="formel-nav-leiste">
        <button
          type="button"
          aria-label="Vorheriges Glied"
          disabled={vorher === null}
          onClick={() => vorher !== null && setAktuell(vorher)}
        >
          Zurück
        </button>
        <button
          type="button"
          aria-label="Nächstes Glied"
          disabled={naechster === null}
          onClick={() => naechster !== null && setAktuell(naechster)}
        >
          Weiter
        </button>
        {zeigeEbenen && (
          <>
            <button
              type="button"
              aria-label="In Teilausdruck hineingehen"
              disabled={tiefer === null}
              onClick={() => tiefer !== null && setAktuell(tiefer)}
            >
              Tiefer
            </button>
            <button
              type="button"
              aria-label="Eine Ebene höher"
              disabled={hoeher === null}
              onClick={() => hoeher !== null && setAktuell(hoeher)}
            >
              Höher
            </button>
          </>
        )}
        {(onSchliessen || !kontrolliert) && (
          <button type="button" aria-label="Teilnavigation schließen" onClick={schliesse}>
            Schließen
          </button>
        )}
      </div>
    </div>
  );
}
