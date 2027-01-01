import type { RefObject } from "react";
import type { Bereich } from "../../../typen/PdfBereich";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import "./pdf-pin.css";

/** A pinned formula/line strip shown fixed above the scrollable PDF area (0.8.89, #3122). */
export interface PdfPinDaten {
  id: number;
  seite: number;
  bereich: Bereich;
  /** Page aspect ratio (`height / width`) for sizing before canvas draw settles. */
  format: number;
}

const PIN_MIN_BREITE = 0.02;
const PIN_MIN_HOEHE = 0.015;
/** Vertical drags narrower than this snap to a full-width horizontal strip across the page. */
const STREIFEN_SCHWELLE_X = 0.08;
/** Thin horizontal swipes expand to a readable single-line height around their vertical midpoint. */
const ZEILE_SCHWELLE_Y = 0.025;
const MIN_ZEILE_HOEHE = 0.045;
const RAND_X = 0.006;
const RAND_Y = 0.006;

const in01 = (n: number) => Math.min(1, Math.max(0, n));

function mitRand(x: number, y: number, b: number, h: number, rx: number, ry: number): Bereich {
  const x1 = in01(x - rx);
  const y1 = in01(y - ry);
  const x2 = in01(x + b + rx);
  const y2 = in01(y + h + ry);
  return { x: x1, y: y1, b: Math.max(0.01, x2 - x1), h: Math.max(0.01, y2 - y1) };
}

/**
 * Normalizes a pointer drag `(ax, ay) -> (x, y)` in `[0, 1]` page shares into a pinned strip/box.
 * Returns `null` for accidental tiny clicks.
 */
export function berechnePinBereich(ax: number, ay: number, x: number, y: number): Bereich | null {
  const x0 = in01(Math.min(ax, x));
  const y0 = in01(Math.min(ay, y));
  const dx = Math.abs(in01(x) - in01(ax));
  const dy = Math.abs(in01(y) - in01(ay));
  if (dx < PIN_MIN_BREITE && dy < PIN_MIN_HOEHE) return null;
  if (dx < STREIFEN_SCHWELLE_X) {
    const y1 = in01(y0 - 0.004);
    const y2 = in01(y0 + dy + 0.004);
    return { x: 0, y: y1, b: 1, h: Math.max(PIN_MIN_HOEHE, y2 - y1) };
  }
  if (dy < ZEILE_SCHWELLE_Y) {
    const mitte = y0 + dy / 2;
    const h = Math.max(MIN_ZEILE_HOEHE, dy + RAND_Y * 2);
    const y1 = in01(mitte - h / 2);
    const y2 = in01(y1 + h);
    return mitRand(x0, y1, dx, y2 - y1, RAND_X, 0);
  }
  return mitRand(x0, y0, dx, dy, RAND_X, RAND_Y);
}

/** Pads an active DOM text selection so formulas/ascenders stay readable when pinned. */
export function pinBereichAusAuswahl(bereich: Bereich): Bereich {
  const h = Math.max(0.04, bereich.h + 0.016);
  const mitte = bereich.y + bereich.h / 2;
  const y1 = in01(mitte - h / 2);
  const y2 = in01(y1 + h);
  return mitRand(bereich.x, y1, bereich.b, y2 - y1, 0.012, 0);
}

/** Expected CSS pixel box for the pinned canvas at the current page width `blattBreite`. */
export function pinStreifenGroesse(bereich: Bereich, blattBreite: number, format: number): { breite: number; hoehe: number } {
  const w = Math.max(1, blattBreite);
  const f = format > 0 ? format : Math.SQRT2;
  return {
    breite: Math.max(1, Math.round(w * bereich.b)),
    hoehe: Math.max(1, Math.round(w * f * bereich.h)),
  };
}

/** Quiet inline prompt shown above the scrollable PDF area while dragging a strip to pin. */
export function PdfPinHinweis({ onAbbrechen }: { onAbbrechen: () => void }) {
  const [sprache] = useAppSprache();
  return (
    <div className="pdf-pin-hinweis" role="status">
      <SymbolBild name="pin" groesse={14} />
      <span className="pdf-pin-hinweis-text">
        {uebersetze(
          sprache,
          "Zeile oder Formel-Ausschnitt auf der Seite aufziehen",
          "Drag across a line or formula on the page",
        )}
      </span>
      <button
        type="button"
        className="pdf-pin-abbrechen"
        aria-label={uebersetze(sprache, "Anpinnen abbrechen", "Cancel pinning")}
        onClick={onAbbrechen}
      >
        {uebersetze(sprache, "Abbrechen", "Cancel")}
      </button>
    </div>
  );
}

/**
 * Fixed pinned PDF strip rendered above `.pdf-flaeche` so scrolling pages pass cleanly underneath
 * without triggering any layout or canvas redraw work on scroll.
 */
export function PdfPinStreifen({
  pin,
  blattBreite,
  canvasRef,
  onSpringe,
  onLoesen,
}: {
  pin: PdfPinDaten;
  blattBreite: number;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  onSpringe: () => void;
  onLoesen: () => void;
}) {
  const [sprache] = useAppSprache();
  const groesse = pinStreifenGroesse(pin.bereich, blattBreite, pin.format);
  return (
    <div
      className="pdf-pin-streifen"
      role="region"
      aria-label={uebersetze(
        sprache,
        `Angepinnter Ausschnitt von Seite ${pin.seite}`,
        `Pinned clip from page ${pin.seite}`,
      )}
    >
      <div className="pdf-pin-kopf">
        <button
          type="button"
          className="pdf-pin-seite"
          aria-label={uebersetze(
            sprache,
            `Zur angepinnten Stelle auf Seite ${pin.seite} springen`,
            `Jump to pinned section on page ${pin.seite}`,
          )}
          onClick={onSpringe}
        >
          <SymbolBild name="pin" groesse={14} />
          <span>{uebersetze(sprache, `S. ${pin.seite}`, `p. ${pin.seite}`)}</span>
        </button>
        <button
          type="button"
          className="pdf-pin-loesen"
          aria-label={uebersetze(sprache, "Angepinnten Ausschnitt lösen", "Unpin clip")}
          onClick={onLoesen}
        >
          <SymbolBild name="schliessen" groesse={14} />
          <span>{uebersetze(sprache, "Lösen", "Unpin")}</span>
        </button>
      </div>
      <div className="pdf-pin-inhalt">
        <div className="pdf-pin-bild" style={{ width: `min(100%, ${groesse.breite}px)` }}>
          <canvas
            ref={canvasRef}
            className="pdf-pin-canvas"
            aria-label={uebersetze(
              sprache,
              `Angepinnter PDF-Ausschnitt, Seite ${pin.seite}`,
              `Pinned PDF clip, page ${pin.seite}`,
            )}
          />
        </div>
      </div>
    </div>
  );
}
