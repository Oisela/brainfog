import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { BrettElement } from "../../../typen/BrettElement";
import type { Bereich } from "../../../typen/PdfBereich";
import { PdfFenster } from "../ansichten/PdfFenster";
import { ladePdf } from "../ansichten/pdf-laden";
import { pdfLesen } from "../api";
import { Dialog } from "../design/Dialog";
import { EINHEIT } from "./geometrie";
import { pdfLeiste } from "./pdf-leiste";
import { Text } from "./karten";
import "./karten-k2.css";

type Ausschnitt = Extract<BrettElement, { art: "ausschnitt" }>;

/** No page wider than this, however small the cut-out: pdf.js would be asked for an absurd zoom. */
const HOECHSTENS_PX = 2400;

export type AusschnittLage =
  | { art: "laedt"; datei?: string }
  | { art: "da"; datei: string }
  | { art: "fehlt"; titel: string; grund: string; datei?: string };

/**
 * The width of a whole page at which its text reads as big as the board's formulas (7. 12.): an A4
 * page (595 pt) with body text of 10 pt at 1.6 px per pt. A wide tile no longer blows the text up.
 * shortcut: assumes A4; a page of another size is a bit off, read its width from pdf.js if it matters.
 */
const SEITE_TEXTGROSS = 595 * 1.6;

/** Returns false if the canvas is 0×0 or its 2D pixel buffer is completely transparent (blank, #1998). */
export function hatCanvasInhalt(canvas: HTMLCanvasElement | null): boolean {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return false;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d");
  } catch {
    return true;
  }
  if (!ctx || typeof ctx.getImageData !== "function") return true;
  try {
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const pixel = data.length / 4;
    if (pixel === 0) return false;
    // Check every pixel on small canvases, or ~4096 evenly spaced pixels on large ones.
    const schritt = Math.max(1, Math.floor(pixel / 4096)) * 4;
    for (let i = 3; i < data.length; i += schritt) {
      if (data[i] > 0) return true;
    }
    return false;
  } catch {
    // Tainted or non-readable canvas: assume drawn rather than falsely hiding it.
    return true;
  }
}

/**
 * Loads a PDF cut-out through the app's one PDF path (`brett_ausschnitt_pdf` + `pdf_lesen`, pdf.js),
 * draws `bereich` onto `leinwand`, and closes the document right away so no worker stays around.
 */
export function usePdfAusschnitt(
  quelle: string,
  seite: number,
  bereich: Bereich,
  breite: number,
  aktiv = true,
): { lage: AusschnittLage; leinwand: RefObject<HTMLCanvasElement | null> } {
  const [lage, setLage] = useState<AusschnittLage>({ art: "laedt" });
  const [neuZeichnen, setNeuZeichnen] = useState(0);
  const leinwand = useRef<HTMLCanvasElement>(null);
  const { x, y, b, h } = bereich;

  // Drawn already: a new width (he resizes the tile, F38) keeps the picture, scaled, until he stops.
  const gezeigt = lage.art === "da";
  useEffect(() => {
    if (!aktiv) {
      setLage({ art: "laedt" });
      return;
    }
    let aktuell = true;
    // Cancels a drawing still running when the card goes or changes.
    let schliesse: (() => void) | undefined;
    if (!gezeigt) setLage({ art: "laedt" });
    const neu = () =>
      invoke<string>("brett_ausschnitt_pdf", { quelle })
        .then(
          async (datei) => {
            if (!aktuell) return;
            if (!gezeigt) setLage({ art: "laedt", datei });
            try {
              const canvas = leinwand.current;
              if (!canvas) throw "Canvas nicht bereit.";
              if (!(b > 0 && h > 0 && breite > 0)) throw "Ungültiger PDF-Bereich.";
              const d = await ladePdf(await pdfLesen(datei));
              schliesse = d.schliesse;
              // Closed as soon as the cut-out is drawn: no pdf.js document and worker per tile on the board.
              try {
                if (!aktuell) return;
                if (seite > d.seiten) throw `Das PDF hat nur ${d.seiten} Seiten, nicht ${seite}.`;
                // shortcut: drawn once at the card's width, so a deep zoom on the board blurs; upgrade with a redraw on zoom.
                await d.zeichne(seite, canvas, Math.min(breite / b, SEITE_TEXTGROSS, HOECHSTENS_PX), { x, y, b, h });
              } finally {
                d.schliesse();
              }
              if (!aktuell) return;
              // Never mark "da" when the canvas stayed 0×0 or blank/transparent (e.g. cancelled render, #1998).
              if (leinwand.current !== canvas || !hatCanvasInhalt(canvas)) {
                throw "PDF-Ausschnitt blieb leer.";
              }
              setLage({ art: "da", datei });
            } catch (e) {
              if (aktuell) setLage({ art: "fehlt", titel: "PDF fehlt", grund: String(e), datei });
            }
          },
          // The core refuses a source that is gone and the PDF of an exam kept back.
          (e) => aktuell && setLage({ art: "fehlt", titel: String(e).includes("zurückgehalten") ? "PDF gesperrt" : "PDF fehlt", grund: String(e) }),
        );
    // Each drawing reads the whole PDF: while he drags the corner, only once he stops.
    let warte: ReturnType<typeof setTimeout> | undefined;
    if (gezeigt) warte = setTimeout(neu, 300);
    else void neu();
    return () => {
      aktuell = false;
      clearTimeout(warte);
      schliesse?.();
    };
  }, [quelle, seite, breite, x, y, b, h, aktiv, neuZeichnen]);

  // If the browser clears the canvas backing store on resize/remount while marked "da", redraw once (#1998).
  useEffect(() => {
    if (!aktiv || lage.art !== "da") return;
    const canvas = leinwand.current;
    if (!canvas) return;
    const pruefe = () => {
      if (!hatCanvasInhalt(canvas)) {
        setLage({ art: "laedt", datei: lage.datei });
        setNeuZeichnen((n) => n + 1);
      }
    };
    pruefe();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(pruefe);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [aktiv, lage.art, lage.datei]);

  return { lage, leinwand };
}

/**
 * Card `ausschnitt` (BRETT-K2): the page of the PDF through the app's one PDF path (`pdf_lesen`,
 * pdf.js), cut to `bereich`, with the source below and "Im PDF öffnen" (the PDF view, `PdfFenster`,
 * with the place framed; on the page "Tutor" the sidebar beside the board, A8). A PDF missing on this device or kept back shows the element's text.
 */
export function AusschnittKarte({ el, style }: { el: Ausschnitt; style: CSSProperties }) {
  const [offen, setOffen] = useState(false);
  const [pdfFehler, setPdfFehler] = useState<string | null>(null);
  const { lage, leinwand } = usePdfAusschnitt(el.quelle, el.seite, el.bereich, el.b * EINHEIT);

  const datei = lage.datei;
  const pfad = datei ?? el.quelle;
  return (
    <div className="brett-el brett-ausschnitt" data-id={el.id} aria-busy={lage.art === "laedt" || undefined} style={style} role="figure" aria-label={`Ausschnitt: ${el.text}`}>
      <div className="brett-ausschnitt-bild">
        <canvas ref={leinwand} hidden={lage.art !== "da"} />
        {lage.art === "laedt" && <p className="gedaempft">PDF wird geladen …</p>}
        {lage.art === "fehlt" && (
          <div className="brett-ausschnitt-ersatz">
            <span className="etikett">{lage.titel}</span>
            <p>
              <Text text={el.text} />
            </p>
            <span className="mono gedaempft">{lage.grund}</span>
          </div>
        )}
      </div>
      {/* Above the picture, small and without a frame: the file name is the link into the PDF. */}
      <p className="brett-ausschnitt-quelle">
        {lage.art === "da" ? (
          <button
            type="button"
            className="verweis"
            aria-label="Im PDF öffnen"
            title={`${pfad}: im PDF öffnen`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => (pdfLeiste.da() ? pdfLeiste.zeige(lage.datei, el.seite, "ich", { bereich: el.bereich }) : setOffen(true))}
          >
            {pfad.split("/").pop()}, S. {el.seite}
          </button>
        ) : (
          <span className="gedaempft" title={pfad}>
            {pfad.split("/").pop()}, S. {el.seite}
          </span>
        )}
      </p>
      {/* Dragged with the tool "Auswählen", the board makes the tile wider (BrettFlaeche, F38). */}
      <span className="brett-ausschnitt-groesse" title="Ziehen: größer oder kleiner" aria-hidden />
      {offen && datei && (
        <Dialog className="dialog brett-ausschnitt-pdf" label={`PDF ${datei}`} onSchliessen={() => setOffen(false)} portal>
          <button type="button" onClick={() => setOffen(false)}>
            Schließen
          </button>
          <PdfFenster datei={datei} seite={el.seite} sprung={{ seite: el.seite, nr: 1, markiere: { bereich: el.bereich } }} onFehler={setPdfFehler} />
          {pdfFehler && <p className="fehler">{pdfFehler}</p>}
        </Dialog>
      )}
    </div>
  );
}
