import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { FormelTeil } from "../../../../typen/FormelTeil";
import type { Vertrauen } from "../../markdown/render";
import { gesetzt } from "./umformung";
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

/** Collects the sibling chain containing `aktuell` by following `vor` and `nach` from `lern-core`. */
function geschwisterKette(teile: readonly FormelTeil[], aktuell: number): number[] {
  if (aktuell < 0 || aktuell >= teile.length) return [];
  let start = aktuell;
  for (let n = 0; n < teile.length; n++) {
    const prev = teile[start].vor;
    if (prev === null || prev < 0 || prev >= teile.length) break;
    start = prev;
  }
  const kette: number[] = [];
  for (let c: number | null = start; c !== null && c >= 0 && c < teile.length && kette.length < teile.length; c = teile[c].nach) {
    kette.push(c);
  }
  return kette;
}

/**
 * Step-by-step navigation over the pieces of one LaTeX formula (0.9, FL3C), backed by
 * `lern_core::formel::formel_teilstuecke` and FS2 German spoken text.
 *
 * Expects the caller's already rendered KaTeX `html` for the idle state so formulas are only set
 * once and zero IPC calls happen until the user opens the navigation via "Teile" or double-click.
 */
export function FormelNavigation({
  tex,
  html,
  vertrauen,
}: {
  tex: string;
  html: string;
  vertrauen: Vertrauen;
}) {
  const [offen, setOffen] = useState(false);
  const [geladen, setGeladen] = useState<GeladeneTeile>(LEER);
  const [aktuell, setAktuell] = useState(-1);
  const navRef = useRef<HTMLDivElement>(null);
  const oeffnenRef = useRef<HTMLButtonElement>(null);
  const fokusZurueckRef = useRef(false);

  useEffect(() => {
    if (!offen) {
      setGeladen(LEER);
      setAktuell(-1);
      if (fokusZurueckRef.current) {
        fokusZurueckRef.current = false;
        oeffnenRef.current?.focus();
      }
      return;
    }
    let abgebrochen = false;
    void invoke<FormelTeil[]>("formel_teilstuecke", { latex: tex })
      .then((teile) => {
        if (abgebrochen) return;
        const liste = Array.isArray(teile) ? teile : [];
        setGeladen({ tex, teile: liste, fehler: false });
        setAktuell(liste.length > 0 ? (liste[0].hinein ?? 0) : -1);
      })
      .catch(() => {
        if (abgebrochen) return;
        setGeladen({ tex, teile: [], fehler: true });
        setAktuell(-1);
      });
    return () => {
      abgebrochen = true;
    };
  }, [offen, tex]);

  useEffect(() => {
    if (offen && geladen.tex === tex && geladen.teile.length > 0) {
      navRef.current?.focus();
    }
  }, [offen, geladen.tex, geladen.teile.length, tex]);

  function schliesse() {
    fokusZurueckRef.current = true;
    setOffen(false);
  }

  const ruheKnoten = <span dangerouslySetInnerHTML={{ __html: html }} />;

  if (!offen) {
    return (
      <span
        className="formel-nav-anker"
        onDoubleClick={(e) => {
          e.stopPropagation();
          setOffen(true);
        }}
      >
        {ruheKnoten}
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
    return ruheKnoten;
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
        {ruheKnoten}
        <div className="formel-nav-leiste">
          <span className="formel-nav-lesart" role="status">
            Keine Teilausdrücke verfügbar.
          </span>
          <button type="button" aria-label="Teilnavigation schließen" onClick={schliesse}>
            Schließen
          </button>
        </div>
      </div>
    );
  }

  const geschwister = geschwisterKette(teile, aktuell);
  const posNr = Math.max(1, geschwister.indexOf(aktuell) + 1);
  const vorher = teil.vor;
  const naechster = teil.nach;
  const tiefer = teil.hinein;
  const hoeher = teil.hinaus;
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
          const teilGesetzt = teilHtml(eintrag.latex, vertrauen);
          return (
            <button
              key={eintrag.id}
              type="button"
              className={istDieser ? "formel-nav-teil formel-nav-aktiv" : "formel-nav-teil"}
              aria-current={istDieser ? "true" : undefined}
              aria-label={eintrag.sprechtext || eintrag.latex}
              onClick={() => setAktuell(idx)}
            >
              {teilGesetzt === null ? <span>{eintrag.latex}</span> : <span dangerouslySetInnerHTML={{ __html: teilGesetzt }} />}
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
        <button type="button" aria-label="Teilnavigation schließen" onClick={schliesse}>
          Schließen
        </button>
      </div>
    </div>
  );
}
