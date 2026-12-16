import type { DragEvent } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import "./raster.css";

export interface PdfAbsatz {
  text: string;
  /** A highlighted passage can be dragged onto the whiteboard. */
  markiert?: boolean;
}

export interface PdfSeite {
  nr: number;
  absaetze: readonly PdfAbsatz[];
}

export interface PdfSpalteProps {
  titel: string;
  seiten: readonly PdfSeite[];
  seitenGesamt: number;
  /** Where the PDF sits: as a column beside the board (reading) or as its own grid on it (working). */
  ort: "seite" | "brett";
  umschalten: () => void;
  zuklappen?: () => void;
}

/** Data a dragged highlight carries to the board. */
export const PDF_ZUG_TYP = "application/x-brainfog-pdf-stelle";

/**
 * A PDF as one piece: pages stacked, highlights draggable. The same piece stands in the right column
 * or, switched, inside a grid on the whiteboard; the switch sits on the PDF itself.
 */
export function PdfSpalte({ titel, seiten, seitenGesamt, ort, umschalten, zuklappen }: PdfSpalteProps) {
  const ziehe = (e: DragEvent, text: string, seite: number) => {
    e.dataTransfer.setData(PDF_ZUG_TYP, JSON.stringify({ text, seite, quelle: titel }));
    e.dataTransfer.setData("text/plain", text);
    e.dataTransfer.effectAllowed = "copy";
  };
  return (
    <section className="pdf-spalte" data-ort={ort} aria-label={`PDF ${titel}`}>
      <header className="pdf-spalte-kopf">
        <SymbolBild name="buch" />
        <span className="pdf-spalte-titel">{titel}</span>
        <button type="button" onClick={umschalten}>
          {ort === "seite" ? "Aufs Whiteboard" : "An die Seite"}
        </button>
        {zuklappen && (
          <button type="button" className="raster-symbol" aria-label="PDF schließen" onClick={zuklappen}>
            <SymbolBild name="schliessen" />
          </button>
        )}
      </header>
      <div className="pdf-spalte-seiten">
        {seiten.map((s) => (
          <div key={s.nr} className="pdf-spalte-blatt" aria-label={`Seite ${s.nr}`}>
            {s.absaetze.map((a, i) =>
              a.markiert ? (
                <p key={i} className="pdf-markiert" draggable onDragStart={(e) => ziehe(e, a.text, s.nr)}>
                  {a.text}
                </p>
              ) : (
                <p key={i}>{a.text}</p>
              ),
            )}
            <span className="pdf-spalte-nr">{s.nr}</span>
          </div>
        ))}
      </div>
      <footer className="pdf-spalte-fuss">
        {seiten[0]?.nr ?? 1} / {seitenGesamt}
      </footer>
    </section>
  );
}
