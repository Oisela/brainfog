import { useEffect, useState } from "react";
import { lektionApi } from "./lektion";
import type { LektionGliederung } from "../../../typen/LektionGliederung";
import type { LektionKapitel } from "../../../typen/LektionKapitel";

export type Seiten = { von: number; bis: number };

/** What is ticked under one PDF. Kept by the window, so it survives Weiter/Zurück and search. */
export type KapitelWahl = { haken: number[]; von: string; bis: string; bereiche: Seiten[] };

export const KEINE_WAHL: KapitelWahl = { haken: [], von: "", bis: "", bereiche: [] };

/** Indices of the entries below `i`: those after it until one of its level or above. */
function unter(k: LektionKapitel[], i: number): number[] {
  const out: number[] = [];
  for (let j = i + 1; j < k.length && k[j].ebene > k[i].ebene; j++) out.push(j);
  return out;
}

/**
 * The ranges to send: each ticked chapter not inside a ticked one, then the typed pages. Pure,
 * so the window's summary and the test see the same as the core.
 */
export function bereicheAus(
  k: LektionKapitel[],
  haken: ReadonlySet<number>,
  von: string,
  bis: string,
  seiten: number,
): Seiten[] {
  const drin = new Set([...haken].flatMap((i) => unter(k, i)));
  const out = [...haken]
    .filter((i) => !drin.has(i) && k[i])
    .sort((a, b) => a - b)
    .map((i) => ({ von: k[i].von, bis: k[i].bis }));
  const a = Number(von);
  const b = bis.trim() ? Number(bis) : a;
  if (Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b >= 1 && a <= seiten && b <= seiten) {
    out.push({ von: Math.min(a, b), bis: Math.max(a, b) });
  }
  return out;
}

export const spanne = (s: Seiten) => (s.von === s.bis ? `${s.von}` : `${s.von}–${s.bis}`);

/**
 * Under a chosen PDF on „Quellen“ (#1337): its chapters to tick, or pages from … to …. Nothing
 * ticked means the whole file, as before. The core sends only these pages to the tutor.
 */
export function Kapitelwahl({
  datei,
  wahl = KEINE_WAHL,
  onWahl,
  laden = lektionApi.gliederung,
}: {
  datei: string;
  wahl?: KapitelWahl;
  onWahl: (w: KapitelWahl) => void;
  laden?: (datei: string) => Promise<LektionGliederung | null>;
}) {
  const [g, setG] = useState<LektionGliederung | null>(null);
  const haken = new Set(wahl.haken);
  const { von, bis } = wahl;
  useEffect(() => {
    let aus = false;
    laden(datei).then(
      (x) => aus || setG(x),
      () => {},
    );
    return () => {
      aus = true;
    };
  }, [datei]);
  const k = g?.kapitel ?? [];
  const melde = (h: Set<number>, v: string, b: string) =>
    g && onWahl({ haken: [...h], von: v, bis: b, bereiche: bereicheAus(k, h, v, b, g.seiten) });
  if (!g || g.seiten === 0) return null;
  const drin = new Set([...haken].flatMap((i) => unter(k, i)));
  const id = `kapitel-${datei}`;
  return (
    <div className="lektion-kapitelwahl">
      <p className="lektion-titel" id={id}>
        {k.length ? "Nur diese Kapitel (leer = ganzes Skript)" : "Nur diese Seiten (leer = alle)"}
      </p>
      {k.length > 0 && (
        <ul className="lektion-kapitel" aria-labelledby={id}>
          {k.map((x, i) => (
            <li key={i} style={{ paddingLeft: `${(x.ebene - 1) * 1.25}rem` }}>
              <label className={haken.has(i) || drin.has(i) ? "lektion-quelle gewaehlt" : "lektion-quelle"}>
                <input
                  type="checkbox"
                  checked={haken.has(i) || drin.has(i)}
                  disabled={drin.has(i)}
                  onChange={(e) => {
                    const h = new Set(haken);
                    if (e.target.checked) h.add(i);
                    else h.delete(i);
                    melde(h, von, bis);
                  }}
                />
                <span>{x.titel}</span>
                <small>S. {spanne(x)}</small>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="lektion-seiten">
        <span>{k.length ? "oder Seiten" : "Seiten"}</span>
        <input
          type="number"
          min={1}
          max={g.seiten}
          aria-label="Seite von"
          placeholder="von"
          value={von}
          onChange={(e) => melde(haken, e.target.value, bis)}
        />
        <span>bis</span>
        <input
          type="number"
          min={1}
          max={g.seiten}
          aria-label="Seite bis"
          placeholder="bis"
          value={bis}
          onChange={(e) => melde(haken, von, e.target.value)}
        />
        <small>von {g.seiten}</small>
      </div>
    </div>
  );
}
