import { useCallback, useEffect, useMemo, useState } from "react";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { Kiste } from "../geometrie";
import { abdeckBox, abdeckbareElemente, kachelBezeichnung, zaehleAufgedeckt } from "./abdecken";
import "./abdecken.css";

export interface AbdeckSteuerung {
  aktiv: boolean;
  abdeckbare: BrettLiegend[];
  aufgedeckt: ReadonlySet<string>;
  anzahlAufgedeckt: number;
  gesamt: number;
  startenOderBeenden: () => void;
  umschalten: (id: string) => void;
  alleAbdecken: () => void;
  alleAufdecken: () => void;
  beenden: () => void;
}

/**
 * Ephemeral view state for whiteboard cover mode (#2639).
 * Never mutates persisted board JSON and resets cleanly whenever the active board changes.
 */
export function useAbdeckModus(brettId: string, elemente: readonly BrettLiegend[]): AbdeckSteuerung {
  const [aktiv, setAktiv] = useState(false);
  const [aufgedeckt, setAufgedeckt] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    setAktiv(false);
    setAufgedeckt(new Set());
  }, [brettId]);

  const abdeckbare = useMemo(() => abdeckbareElemente(elemente), [elemente]);
  const { aufgedeckt: anzahlAufgedeckt, gesamt } = useMemo(
    () => zaehleAufgedeckt(elemente, aufgedeckt),
    [elemente, aufgedeckt],
  );

  const startenOderBeenden = useCallback(() => {
    setAktiv((an) => {
      setAufgedeckt(new Set());
      return !an;
    });
  }, []);

  const umschalten = useCallback((id: string) => {
    setAufgedeckt((alt) => {
      const neu = new Set(alt);
      if (neu.has(id)) neu.delete(id);
      else neu.add(id);
      return neu;
    });
  }, []);

  const alleAbdecken = useCallback(() => {
    setAufgedeckt(new Set());
  }, []);

  const alleAufdecken = useCallback(() => {
    setAufgedeckt(new Set(abdeckbare.map((el) => el.id)));
  }, [abdeckbare]);

  const beenden = useCallback(() => {
    setAktiv(false);
    setAufgedeckt(new Set());
  }, []);

  return {
    aktiv,
    abdeckbare,
    aufgedeckt,
    anzahlAufgedeckt,
    gesamt,
    startenOderBeenden,
    umschalten,
    alleAbdecken,
    alleAufdecken,
    beenden,
  };
}

/** Compact top action bar shown while cover mode is active. */
export function AbdeckLeiste({
  aufgedeckt,
  gesamt,
  onAlleAbdecken,
  onAlleAufdecken,
  onBeenden,
}: {
  aufgedeckt: number;
  gesamt: number;
  onAlleAbdecken: () => void;
  onAlleAufdecken: () => void;
  onBeenden: () => void;
}) {
  return (
    <div
      className="brett-abdeck-leiste"
      role="toolbar"
      aria-label="Abdeck-Modus"
      data-testid="brett-abdeck-leiste"
    >
      <span className="brett-abdeck-zaehler" aria-live="polite" data-testid="brett-abdeck-zaehler">
        {aufgedeckt} / {gesamt} aufgedeckt
      </span>
      <button
        type="button"
        title="Alle Kacheln wieder abdecken"
        data-testid="brett-abdeck-alle-zu"
        disabled={aufgedeckt === 0}
        onClick={onAlleAbdecken}
      >
        Alle abdecken
      </button>
      <button
        type="button"
        title="Alle Kacheln aufdecken"
        data-testid="brett-abdeck-alle-auf"
        disabled={gesamt === 0 || aufgedeckt >= gesamt}
        onClick={onAlleAufdecken}
      >
        Alle aufdecken
      </button>
      <button
        type="button"
        title="Abdeck-Modus beenden (Esc)"
        data-testid="brett-abdeck-beenden"
        onClick={onBeenden}
      >
        Beenden
      </button>
    </div>
  );
}

/**
 * Clickable and keyboard-accessible cover overlays placed in `.brett-ebene` (world coordinates)
 * so every tile keeps its spatial position on the whiteboard.
 */
export function AbdeckEbene({
  elemente,
  kisten,
  aufgedeckt,
  onUmschalten,
}: {
  elemente: readonly BrettLiegend[];
  kisten: ReadonlyMap<string, Kiste>;
  aufgedeckt: ReadonlySet<string>;
  onUmschalten: (id: string) => void;
}) {
  return (
    <>
      {elemente.map((el) => {
        const k = abdeckBox(el, kisten.get(el.id));
        const istAuf = aufgedeckt.has(el.id);
        const name = kachelBezeichnung(el);
        return (
          <button
            key={el.id}
            type="button"
            className={`brett-abdeckung${istAuf ? " aufgedeckt" : ""}`}
            data-abdeckung-fuer={el.id}
            data-aufgedeckt={istAuf ? "true" : "false"}
            aria-pressed={istAuf}
            aria-label={istAuf ? `${name} wieder abdecken` : `${name} aufdecken`}
            title={istAuf ? `${name} wieder abdecken` : `${name} aufdecken (Klick, Enter oder Leertaste)`}
            style={
              istAuf
                ? { left: k.x + k.b, top: k.y }
                : { left: k.x, top: k.y, width: k.b, height: k.h }
            }
            onPointerDown={(e) => e.stopPropagation()}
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
            <span className="brett-abdeckung-hinweis">{istAuf ? "Abdecken" : `${name} aufdecken`}</span>
          </button>
        );
      })}
    </>
  );
}
