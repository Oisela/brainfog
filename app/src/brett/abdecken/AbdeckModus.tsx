import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { Hilfe } from "../../design/Hilfe";
import type { Kiste } from "../geometrie";
import {
  abdeckBox,
  abdeckbareElemente,
  kachelBezeichnung,
  knopfLage,
  wiederholeNochmal,
  zaehleAufgedeckt,
  zaehleBewertungen,
  type SelbstBewertung,
} from "./abdecken";
import "./abdecken.css";

interface AbdeckZustand {
  aufgedeckt: ReadonlySet<string>;
  bewertungen: ReadonlyMap<string, SelbstBewertung>;
}

const LEER_ZUSTAND: AbdeckZustand = {
  aufgedeckt: new Set(),
  bewertungen: new Map(),
};

interface AbdeckKontext {
  bewertungen: ReadonlyMap<string, SelbstBewertung>;
  anzahlGewusst: number;
  anzahlNochmal: number;
  bewerten: (id: string, wert: SelbstBewertung) => void;
  nurNochmalAbdecken: () => void;
}

/**
 * Links `useAbdeckModus` to `AbdeckEbene` and `AbdeckLeiste` via callback identity so
 * `BrettFlaeche` needs no prop changes while concurrent board instances stay isolated.
 */
const ABDECK_KONTEXT = new WeakMap<object, { current: AbdeckKontext }>();
const LEER_BEWERTUNGEN: ReadonlyMap<string, SelbstBewertung> = new Map();

export interface AbdeckSteuerung {
  aktiv: boolean;
  abdeckbare: BrettLiegend[];
  aufgedeckt: ReadonlySet<string>;
  bewertungen: ReadonlyMap<string, SelbstBewertung>;
  anzahlAufgedeckt: number;
  anzahlGewusst: number;
  anzahlNochmal: number;
  gesamt: number;
  startenOderBeenden: () => void;
  umschalten: (id: string) => void;
  bewerten: (id: string, wert: SelbstBewertung) => void;
  nurNochmalAbdecken: () => void;
  alleAbdecken: () => void;
  alleAufdecken: () => void;
  beenden: () => void;
}

/**
 * Ephemeral view state for whiteboard cover mode (#2639, #2651).
 * Never mutates persisted board JSON and resets cleanly whenever the active board changes.
 */
export function useAbdeckModus(brettId: string, elemente: readonly BrettLiegend[]): AbdeckSteuerung {
  const [aktiv, setAktiv] = useState(false);
  const [zustand, setZustand] = useState<AbdeckZustand>(LEER_ZUSTAND);

  // Reset while rendering: an effect would first show the old board's covers on the new board.
  const [letztesBrett, setLetztesBrett] = useState(brettId);
  if (letztesBrett !== brettId) {
    setLetztesBrett(brettId);
    setAktiv(false);
    setZustand(LEER_ZUSTAND);
  }

  const abdeckbare = useMemo(() => abdeckbareElemente(elemente), [elemente]);
  const { aufgedeckt: anzahlAufgedeckt, gesamt } = useMemo(
    () => zaehleAufgedeckt(elemente, zustand.aufgedeckt),
    [elemente, zustand.aufgedeckt],
  );
  const { gewusst: anzahlGewusst, nochmal: anzahlNochmal } = useMemo(
    () => zaehleBewertungen(elemente, zustand.bewertungen),
    [elemente, zustand.bewertungen],
  );

  const startenOderBeenden = useCallback(() => {
    setAktiv((an) => !an);
    setZustand(LEER_ZUSTAND);
  }, []);

  const umschalten = useCallback((id: string) => {
    setZustand((alt) => {
      const neuAuf = new Set(alt.aufgedeckt);
      const neuBew = new Map(alt.bewertungen);
      if (neuAuf.has(id)) {
        neuAuf.delete(id);
        neuBew.delete(id);
      } else {
        neuAuf.add(id);
      }
      return { aufgedeckt: neuAuf, bewertungen: neuBew };
    });
  }, []);

  const bewerten = useCallback((id: string, wert: SelbstBewertung) => {
    setZustand((alt) => {
      if (!alt.aufgedeckt.has(id)) return alt;
      const neuBew = new Map(alt.bewertungen);
      if (neuBew.get(id) === wert) neuBew.delete(id);
      else neuBew.set(id, wert);
      return { aufgedeckt: alt.aufgedeckt, bewertungen: neuBew };
    });
  }, []);

  const nurNochmalAbdecken = useCallback(() => {
    setZustand((alt) => wiederholeNochmal(alt.aufgedeckt, alt.bewertungen));
  }, []);

  const alleAbdecken = useCallback(() => {
    setZustand(LEER_ZUSTAND);
  }, []);

  const alleAufdecken = useCallback(() => {
    setZustand((alt) => ({
      // Keep removed tiles too: their ratings survive, and undo must not return them covered but rated.
      aufgedeckt: new Set([...alt.aufgedeckt, ...abdeckbare.map((el) => el.id)]),
      bewertungen: alt.bewertungen,
    }));
  }, [abdeckbare]);

  const beenden = useCallback(() => {
    setAktiv(false);
    setZustand(LEER_ZUSTAND);
  }, []);

  const kontextRef = useRef<AbdeckKontext>({
    bewertungen: zustand.bewertungen,
    anzahlGewusst,
    anzahlNochmal,
    bewerten,
    nurNochmalAbdecken,
  });
  kontextRef.current = {
    bewertungen: zustand.bewertungen,
    anzahlGewusst,
    anzahlNochmal,
    bewerten,
    nurNochmalAbdecken,
  };
  ABDECK_KONTEXT.set(umschalten, kontextRef);
  ABDECK_KONTEXT.set(alleAbdecken, kontextRef);

  return {
    aktiv,
    abdeckbare,
    aufgedeckt: zustand.aufgedeckt,
    bewertungen: zustand.bewertungen,
    anzahlAufgedeckt,
    anzahlGewusst,
    anzahlNochmal,
    gesamt,
    startenOderBeenden,
    umschalten,
    bewerten,
    nurNochmalAbdecken,
    alleAbdecken,
    alleAufdecken,
    beenden,
  };
}

/** Compact action bar at the lower edge of the board, shown while cover mode is active. */
export function AbdeckLeiste({
  aufgedeckt,
  gesamt,
  gewusst: gewusstProp,
  nochmal: nochmalProp,
  onNurNochmalAbdecken,
  onAlleAbdecken,
  onAlleAufdecken,
  onBeenden,
}: {
  aufgedeckt: number;
  gesamt: number;
  gewusst?: number;
  nochmal?: number;
  onNurNochmalAbdecken?: () => void;
  onAlleAbdecken: () => void;
  onAlleAufdecken: () => void;
  onBeenden: () => void;
}) {
  const kontext = ABDECK_KONTEXT.get(onAlleAbdecken)?.current;
  const gewusst = gewusstProp ?? kontext?.anzahlGewusst ?? 0;
  const nochmal = nochmalProp ?? kontext?.anzahlNochmal ?? 0;
  const nurNochmal = onNurNochmalAbdecken ?? kontext?.nurNochmalAbdecken;
  const wurzel = useRef<HTMLDivElement>(null);

  // `.brett-unten` wraps (a long step sentence), so the space it takes is measured, not assumed.
  useLayoutEffect(() => {
    const leiste = wurzel.current;
    const unten = leiste?.parentElement?.querySelector<HTMLElement>(":scope > .brett-unten");
    if (!leiste || !unten) return;
    const miss = () => {
      if (unten.offsetHeight > 0) leiste.style.setProperty("--abdeck-unten", `calc(var(--s3) + ${unten.offsetHeight}px + var(--s2))`);
      else leiste.style.removeProperty("--abdeck-unten");
    };
    miss();
    const groesse = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(miss);
    groesse?.observe(unten);
    return () => groesse?.disconnect();
  }, []);

  return (
    <div
      ref={wurzel}
      className="brett-abdeck-leiste"
      role="toolbar"
      aria-label="Abdeck-Modus"
      data-testid="brett-abdeck-leiste"
    >
      <span className="brett-abdeck-zaehler" aria-live="polite" data-testid="brett-abdeck-zaehler">
        {aufgedeckt} / {gesamt} offen
      </span>
      <span
        className="brett-abdeck-bewertung-zaehler"
        aria-live="polite"
        data-testid="brett-abdeck-bewertung-zaehler"
      >
        Gewusst: {gewusst} · Nochmal: {nochmal}
      </span>
      <button
        type="button"
        aria-label="Nur als Nochmal markierte Kacheln abdecken"
        title="Nur als Nochmal markierte Kacheln für eine Wiederhol-Runde wieder abdecken"
        data-testid="brett-abdeck-nur-nochmal"
        disabled={nochmal === 0 || !nurNochmal}
        onClick={nurNochmal}
      >
        Nur Nochmal
      </button>
      <button
        type="button"
        aria-label="Alle Kacheln abdecken"
        title="Alle Kacheln wieder abdecken (Bewertungen zurücksetzen)"
        data-testid="brett-abdeck-alle-zu"
        disabled={aufgedeckt === 0}
        onClick={onAlleAbdecken}
      >
        Alle zu
      </button>
      <button
        type="button"
        aria-label="Alle Kacheln aufdecken"
        title="Alle verdeckten Kacheln aufdecken"
        data-testid="brett-abdeck-alle-auf"
        disabled={gesamt === 0 || aufgedeckt >= gesamt}
        onClick={onAlleAufdecken}
      >
        Alle auf
      </button>
      <button
        type="button"
        aria-label="Abdeck-Modus beenden"
        title="Abdeck-Modus beenden und alle Kacheln normal anzeigen (Esc)"
        data-testid="brett-abdeck-beenden"
        onClick={onBeenden}
      >
        Beenden
      </button>
      <Hilfe
        name="Abdeck-Modus"
        text="Deckt Inhalts-Kacheln zum Selbstabfragen ab (Überschriften bleiben sichtbar). Klicke eine Kachel zum Aufdecken, markiere sie mit „Gewusst“ (G) oder „Nochmal“ (N) und wiederhole offene Punkte mit „Nur Nochmal“. Esc beendet den Modus."
      />
    </div>
  );
}

/** A crossed-out eye, drawn like `SymbolBild`: stands for "Abdecken" where a narrow tile has no room for the word. */
function AbdeckSymbol() {
  return (
    <svg
      className="symbol"
      viewBox="0 0 20 20"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M2.5 10S5.2 5 10 5s7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5Z" />
      <circle cx="10" cy="10" r="2.2" />
      <path d="m4 16.5 12-13" />
    </svg>
  );
}

/**
 * The part of the board above the action bar, in world pixels. Read from the DOM: while panning, the
 * board moves only by the inline transform of `.brett-welt`, without rendering React (0.9, WBA1).
 */
function useSicht(marke: RefObject<HTMLElement | null>): Kiste | undefined {
  const [sicht, setSicht] = useState<Kiste>();
  const miss = useCallback(() => {
    const welt = marke.current?.closest<HTMLElement>(".brett-welt");
    const brett = welt?.closest<HTMLElement>(".brett");
    if (!welt || !brett || !(brett.clientWidth > 0)) return;
    const { a: k, e: x, f: y } = new DOMMatrixReadOnly(welt.style.transform);
    const unten = brett.querySelector<HTMLElement>(":scope > .brett-abdeck-leiste")?.offsetTop ?? brett.clientHeight;
    const neu = { x: -x / k, y: -y / k, b: brett.clientWidth / k, h: (unten - LUFT) / k };
    setSicht((alt) => (alt && alt.x === neu.x && alt.y === neu.y && alt.b === neu.b && alt.h === neu.h ? alt : neu));
  }, [marke]);

  useLayoutEffect(miss);
  useLayoutEffect(() => {
    const welt = marke.current?.closest<HTMLElement>(".brett-welt");
    const brett = welt?.closest<HTMLElement>(".brett");
    if (!welt || !brett) return;
    const bewegung = new MutationObserver(miss);
    bewegung.observe(welt, { attributes: true, attributeFilter: ["style"] });
    const groesse = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(miss);
    groesse?.observe(brett);
    // The bar also moves without changing its size: with the tutor bar (`--leiste-unten` on the root)
    // and with `.brett-unten` (`--abdeck-unten` on the bar itself).
    bewegung.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    const leiste = brett.querySelector(":scope > .brett-abdeck-leiste");
    if (leiste) {
      groesse?.observe(leiste);
      bewegung.observe(leiste, { attributes: true, attributeFilter: ["style"] });
    }
    return () => {
      bewegung.disconnect();
      groesse?.disconnect();
    };
  }, [marke, miss]);
  return sicht;
}

/** Air between the buttons of a tile and the action bar, in screen pixels. */
const LUFT = 4;

/**
 * Clickable and keyboard-accessible cover overlays placed in `.brett-ebene` (world coordinates)
 * so every tile keeps its spatial position on the whiteboard.
 */
export function AbdeckEbene({
  elemente,
  kisten,
  aufgedeckt,
  bewertungen: bewertungenProp,
  onUmschalten,
  onBewerten,
}: {
  elemente: readonly BrettLiegend[];
  kisten: ReadonlyMap<string, Kiste>;
  aufgedeckt: ReadonlySet<string>;
  bewertungen?: ReadonlyMap<string, SelbstBewertung>;
  onUmschalten: (id: string) => void;
  onBewerten?: (id: string, wert: SelbstBewertung) => void;
}) {
  const kontext = ABDECK_KONTEXT.get(onUmschalten)?.current;
  const bewertungen = bewertungenProp ?? kontext?.bewertungen ?? LEER_BEWERTUNGEN;
  const bewerten = onBewerten ?? kontext?.bewerten;
  const marke = useRef<HTMLSpanElement>(null);
  const sicht = useSicht(marke);

  return (
    <>
      <span ref={marke} hidden />
      {elemente.map((el) => {
        const k = abdeckBox(el, kisten.get(el.id));
        const istAuf = aufgedeckt.has(el.id);
        const bewertung = istAuf ? bewertungen.get(el.id) : undefined;
        const name = kachelBezeichnung(el);
        return (
          <div
            key={el.id}
            className={`brett-abdeckung-gruppe${istAuf ? " aufgedeckt" : ""}`}
            data-bewertung-stand={bewertung ?? undefined}
            style={
              istAuf
                ? knopfLage(k, sicht)
                : { left: k.x, top: k.y, width: k.b, height: k.h }
            }
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (!istAuf || !bewerten || e.ctrlKey || e.metaKey || e.altKey) return;
              const taste = e.key.toLowerCase();
              if (taste === "g") {
                e.preventDefault();
                e.stopPropagation();
                bewerten(el.id, "gewusst");
              } else if (taste === "n") {
                e.preventDefault();
                e.stopPropagation();
                bewerten(el.id, "nochmal");
              }
            }}
          >
            {istAuf && bewerten && (
              <>
                <button
                  type="button"
                  className="brett-abdeckung-urteil gewusst"
                  data-bewerten-fuer={el.id}
                  data-bewertung="gewusst"
                  aria-pressed={bewertung === "gewusst"}
                  aria-label={`${name} als Gewusst markieren`}
                  title={`${name} als Gewusst markieren (Taste G)`}
                  onClick={(e) => {
                    e.stopPropagation();
                    bewerten(el.id, "gewusst");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.stopPropagation();
                      bewerten(el.id, "gewusst");
                    }
                  }}
                >
                  <span aria-hidden="true">✓</span> <span className="brett-abdeckung-wort">Gewusst</span>
                </button>
                <button
                  type="button"
                  className="brett-abdeckung-urteil nochmal"
                  data-bewerten-fuer={el.id}
                  data-bewertung="nochmal"
                  aria-pressed={bewertung === "nochmal"}
                  aria-label={`${name} als Nochmal markieren`}
                  title={`${name} als Nochmal markieren (Taste N)`}
                  onClick={(e) => {
                    e.stopPropagation();
                    bewerten(el.id, "nochmal");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.stopPropagation();
                      bewerten(el.id, "nochmal");
                    }
                  }}
                >
                  <span aria-hidden="true">↺</span> <span className="brett-abdeckung-wort">Nochmal</span>
                </button>
              </>
            )}
            <button
              type="button"
              className={`brett-abdeckung${istAuf ? " aufgedeckt" : ""}`}
              data-abdeckung-fuer={el.id}
              data-aufgedeckt={istAuf ? "true" : "false"}
              aria-pressed={istAuf}
              aria-label={istAuf ? `${name} wieder abdecken` : `${name} aufdecken`}
              title={
                istAuf
                  ? `${name} wieder abdecken (G: Gewusst, N: Nochmal)`
                  : `${name} aufdecken (Klick, Enter oder Leertaste) – danach mit Gewusst (G) oder Nochmal (N) bewerten`
              }
              onClick={(e) => {
                e.stopPropagation();
                onUmschalten(el.id);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  onUmschalten(el.id);
                }
              }}
            >
              {istAuf && <AbdeckSymbol />}
              <span className={istAuf ? "brett-abdeckung-wort" : "brett-abdeckung-hinweis"}>
                {istAuf ? "Abdecken" : `${name} aufdecken`}
              </span>
            </button>
          </div>
        );
      })}
    </>
  );
}
