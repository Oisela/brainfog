import type { ReactNode } from "react";
import "./raster.css";

/** Subject colour of a grid's title bar (`--x1`…`--x5` in tokens.css). */
export type RasterFarbe = "x1" | "x2" | "x3" | "x4" | "x5";

export interface RasterFeld {
  /** Place name the tutor addresses, e.g. "B1" (konzepte/whiteboard-raster.md). */
  platz: string;
  titel: string;
  /** 1 or 2 places wide, or the whole row. */
  breite?: 1 | 2 | "zeile";
  inhalt: ReactNode;
}

export interface RasterProps {
  titel: string;
  farbe: RasterFarbe;
  felder: readonly RasterFeld[];
  /** The place the tutor is working on right now. */
  aktiv?: string;
  /** A grid holding one big thing (a whole PDF, a solution sheet) has no places. */
  ganz?: ReactNode;
  knoepfe?: ReactNode;
}

/**
 * A framed grid on the whiteboard: coloured title on top, at most 4 places side by side (3 on narrow
 * screens, decided by the container width, never by the tutor), growing downwards. The tutor fills
 * places by name so it never computes coordinates.
 */
export function Raster({ titel, farbe, felder, aktiv, ganz, knoepfe }: RasterProps) {
  return (
    <section className="raster" data-farbe={farbe} aria-label={`Raster ${titel}`}>
      <header className="raster-kopf">
        <span className="raster-titel">{titel}</span>
        {knoepfe && <span className="raster-knoepfe">{knoepfe}</span>}
      </header>
      {ganz ? (
        <div className="raster-ganz">{ganz}</div>
      ) : (
        <div className="raster-gitter">
          {felder.map((f) => (
            <article
              key={f.platz}
              className={`raster-feld${f.platz === aktiv ? " raster-aktiv" : ""}`}
              data-breite={f.breite ?? 1}
              aria-label={`${f.platz} ${f.titel}`}
            >
              <div className="raster-feld-kopf">
                <span className="raster-platz">{f.platz}</span>
                <span className="raster-feld-titel">{f.titel}</span>
              </div>
              <div className="raster-feld-inhalt">{f.inhalt}</div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export interface QuellKarteProps {
  text: string;
  quelle: string;
  seite: number;
  oeffneSeite: () => void;
}

/** A passage pulled out of a PDF onto the whiteboard; the page number jumps back to the source. */
export function QuellKarte({ text, quelle, seite, oeffneSeite }: QuellKarteProps) {
  return (
    <figure className="quell-karte">
      <blockquote>{text}</blockquote>
      <figcaption>
        <button type="button" className="verweis" onClick={oeffneSeite}>
          {quelle}, S. {seite}
        </button>
      </figcaption>
    </figure>
  );
}
