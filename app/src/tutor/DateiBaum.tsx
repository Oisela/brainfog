import { useEffect, useMemo, useRef, useState } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { enthaelt, normalisiere } from "../lernen/liste";
import type { Datei } from "../../../typen/Datei";
import "./pdf-suche.css";

const MAX_TREFFER = 20;
/** Up to this many files every folder stands open; above it he opens the one he wants. */
const ORDNER_OFFEN_BIS = 60;

/** Folders he folded open or shut, until the app closes: the picker comes back as he left it (3051). */
const geklappt = new Map<string, boolean>();

export interface SuchDatei {
  vault: string;
  datei: Datei;
}

const LESBAR = /\.(pdf|md)$/i;

/** A file belongs to a cortex once filed there, and before that by its folder (as in the core's `dateien_auf_geraet`). */
const imFach = (d: Datei, cortex: string) => (d.cortex ? d.cortex === cortex : d.pfad.startsWith(`${cortex}/`));

/**
 * The PDFs and Markdown notes on this device to choose from. Without search text the ones of the
 * own cortex (all, if it has none); with it those whose path contains every typed word, own cortex
 * first, capped at 20. `nurFach` leaves out every other cortex.
 */
export function waehleDateien(eintraege: readonly SuchDatei[], suche: string, cortex?: string | null, nurFach = false): SuchDatei[] {
  const da = eintraege.filter((e) => e.datei.da && LESBAR.test(e.datei.pfad));
  const eigene = cortex ? da.filter((e) => imFach(e.datei, cortex)) : [];
  const woerter = normalisiere(suche).split(/\s+/).filter(Boolean);
  if (!woerter.length) return eigene.length ? eigene : da;
  const passt = (e: SuchDatei) => {
    const pfad = normalisiere(e.datei.pfad);
    return woerter.every((w) => enthaelt(pfad, w));
  };
  const andere = nurFach ? [] : da.filter((e) => !cortex || !imFach(e.datei, cortex));
  return [...eigene, ...andere].filter(passt).slice(0, MAX_TREFFER);
}

/** Groups the files by folder path for an Explorer-like tree view (16. 12.). */
function gruppiereNachOrdner(treffer: readonly SuchDatei[]): { ordner: string; eintraege: SuchDatei[] }[] {
  const gruppen = new Map<string, SuchDatei[]>();
  for (const e of treffer) {
    const i = e.datei.pfad.lastIndexOf("/");
    const ordner = i > 0 ? e.datei.pfad.slice(0, i) : "";
    const liste = gruppen.get(ordner) ?? [];
    liste.push(e);
    gruppen.set(ordner, liste);
  }
  return [...gruppen.entries()].map(([ordner, eintraege]) => ({ ordner, eintraege }));
}

/**
 * The one picker for a PDF or a Markdown note (WBB3): search, "Dieses Fach · Alle Dateien" and the
 * folder tree, in the sidebar beside the whiteboard and in the menu of the plane.
 */
export function DateiBaum({ alle, cortex, fehler, onWaehle }: { alle: SuchDatei[] | null; cortex?: string | null; fehler?: string | null; onWaehle: (eintrag: SuchDatei) => void }) {
  const [suche, setSuche] = useState("");
  // What he clicked; until then the own cortex, and every file while he types a name.
  const [umfang, setUmfang] = useState<"fach" | "alle" | null>(null);
  const feld = useRef<HTMLInputElement>(null);
  useEffect(() => {
    feld.current?.focus();
  }, []);
  const hatEigene = useMemo(() => !!cortex && !!alle?.some((e) => imFach(e.datei, cortex) && e.datei.da && LESBAR.test(e.datei.pfad)), [alle, cortex]);
  const nurFach = hatEigene && (umfang ?? (suche.trim() ? "alle" : "fach")) === "fach";
  const treffer = useMemo(
    () => (alle ? waehleDateien(alle, suche, nurFach || suche.trim() ? cortex : null, nurFach) : null),
    [alle, suche, cortex, nurFach],
  );
  const ordner = useMemo(() => (treffer ? gruppiereNachOrdner(treffer) : []), [treffer]);
  const offen = (treffer?.length ?? 0) <= ORDNER_OFFEN_BIS;
  const gesucht = suche.trim() !== "";
  const klappId = (o: string) => `${o || "__root__"}:${offen}`;
  return (
    <div className="wb-pdf-explorer">
      <div className="wb-pdf-filterzeile">
        <input
          ref={feld}
          type="search"
          className="wb-pdf-suche"
          aria-label="PDF oder Notiz suchen"
          placeholder="PDF oder Notiz suchen"
          value={suche}
          onChange={(e) => setSuche(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && suche) {
              e.preventDefault();
              e.stopPropagation();
              e.nativeEvent.stopPropagation();
              setSuche("");
            } else if (e.key === "Enter" && treffer?.length) {
              e.preventDefault();
              onWaehle(treffer[0]);
            }
          }}
        />
        <div className="auswahl wb-pdf-umfang" role="group" aria-label="Welche Dateien">
          <button
            type="button"
            aria-pressed={nurFach}
            disabled={!hatEigene}
            title={hatEigene ? undefined : cortex ? "In diesem Fach liegt noch kein PDF und keine Notiz" : "Hier ist kein Fach offen"}
            onClick={() => setUmfang("fach")}
          >
            Dieses Fach
          </button>
          <button type="button" aria-pressed={!nurFach} onClick={() => setUmfang("alle")}>
            Alle Dateien
          </button>
        </div>
      </div>
      {fehler ? (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      ) : !treffer ? (
        <p className="gedaempft">Dateien werden gesucht …</p>
      ) : !treffer.length ? (
        <p className="gedaempft">
          {suche.trim()
            ? "Nichts gefunden."
            : "Kein PDF in deinen Dateien. Der Tutor kann dir eines zeigen: „zeig mir Seite 42 im Skriptum“."}
        </p>
      ) : (
        <div className="wb-pdf-baum" role="tree" aria-label="PDF-Explorer">
          {ordner.map((g) => (
            <details
              key={klappId(g.ordner)}
              className="wb-pdf-ordner"
              // While he searches every hit shows, whatever he folded before.
              open={(gesucht ? undefined : geklappt.get(klappId(g.ordner))) ?? (offen || !g.ordner)}
              onToggle={(e) => gesucht || geklappt.set(klappId(g.ordner), e.currentTarget.open)}
            >
              {g.ordner && (
                <summary className="wb-pdf-ordner-kopf" title={g.ordner}>
                  <SymbolBild name="ordner" />
                  <span>{g.ordner}</span>
                </summary>
              )}
              <ul className="wb-pdf-wahl" aria-label={g.ordner ? `Dateien in ${g.ordner}` : "PDF oder Notiz wählen"}>
                {g.eintraege.map((e) => {
                  const idx = e.datei.pfad.lastIndexOf("/");
                  const praefix = idx >= 0 ? e.datei.pfad.slice(0, idx + 1) : "";
                  const dateiName = idx >= 0 ? e.datei.pfad.slice(idx + 1) : e.datei.pfad;
                  return (
                    <li key={`${e.vault}:${e.datei.kennung}`}>
                      <button type="button" className="verweis wb-pdf-datei" title={e.datei.pfad} onClick={() => onWaehle(e)}>
                        {praefix && <span className="wb-pdf-pfad-versteckt">{praefix}</span>}
                        <span className="wb-pdf-dateiname">{dateiName}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
