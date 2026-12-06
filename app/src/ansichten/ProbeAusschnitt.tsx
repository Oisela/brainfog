import { useEffect, useRef, useState } from "react";
import type { Bereich } from "../../../typen/PdfBereich";
import { pdfLesen, type Teilaufgabe } from "../api";
import { ladePdf } from "./pdf-laden";

/** Where a part's link points on this device: the file and its page (`pdf_stand`). */
export interface TeilOrt {
  datei: string;
  seite: number;
}

/** No page wider than this, however small the cut-out: pdf.js would be asked for an absurd zoom. */
const HOECHSTENS_PX = 2400;
/** The width the cut-out is drawn at, in CSS pixels; the picture scales down to the column. */
const BREITE = 720;

/** Whether the mock exam can show at least one part as its cut-out (0.9, PP1). */
export function mitAusschnitt(teile: Teilaufgabe[] | null, orte: ReadonlyMap<string, TeilOrt>): boolean {
  return (teile ?? []).some((t) => t.ausschnitt && orte.has(t.nr));
}

/** The task on its page, cut to `bereich`, drawn once through the app's one PDF path. */
export function AusschnittBild({ ort, bereich, nr }: { ort: TeilOrt; bereich: Bereich; nr: string }) {
  const leinwand = useRef<HTMLCanvasElement>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const { x, y, b, h } = bereich;

  useEffect(() => {
    let aktuell = true;
    let schliesse: (() => void) | undefined;
    setFehler(null);
    (async () => {
      const d = await ladePdf(await pdfLesen(ort.datei));
      schliesse = d.schliesse;
      if (!aktuell) return;
      if (ort.seite > d.seiten) throw `Das PDF hat nur ${d.seiten} Seiten, nicht ${ort.seite}.`;
      await d.zeichne(ort.seite, leinwand.current!, Math.min(BREITE / b, HOECHSTENS_PX), { x, y, b, h });
    })()
      .catch((e) => aktuell && setFehler(String(e)))
      .finally(() => schliesse?.());
    return () => {
      aktuell = false;
      schliesse?.();
    };
  }, [ort.datei, ort.seite, x, y, b, h]);

  return fehler ? (
    <p className="gedaempft klein">{fehler}</p>
  ) : (
    <canvas ref={leinwand} className="probe-ausschnitt-bild" aria-label={`Aufgabe ${nr} aus dem PDF`} />
  );
}

/**
 * The parts one below the other, each only as the cut-out of its task (0.9, PP1). A part without
 * a cut-out keeps the jump to its page; the whole PDF is one click away.
 */
export function ProbeAusschnitte({
  teile,
  orte,
  kopf,
  onSeite,
}: {
  teile: Teilaufgabe[];
  orte: ReadonlyMap<string, TeilOrt>;
  kopf: (t: Teilaufgabe) => React.ReactNode;
  onSeite: (seite: number) => void;
}) {
  return (
    <ol className="liste-schlicht probe-ausschnitte" aria-label="Aufgaben aus dem PDF">
      {teile.map((t) => {
        const ort = orte.get(t.nr);
        return (
          <li key={t.nr}>
            {kopf(t)}
            {ort && t.ausschnitt ? (
              <AusschnittBild ort={ort} bereich={t.ausschnitt} nr={t.nr} />
            ) : (
              ort && (
                <button className="verweis klein" onClick={() => onSeite(ort.seite)}>
                  Seite {ort.seite}
                </button>
              )
            )}
          </li>
        );
      })}
    </ol>
  );
}
