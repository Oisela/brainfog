import { useEffect, useRef, useState } from "react";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import {
  FEEDBACK_UI,
  MARKIERUNGEN_MAX,
  elementUnter,
  entferne,
  fuegeHinzu,
  rahmenAus,
  setzeText,
  zielAusElement,
  zielAusRahmen,
  type Markierung,
  type Rahmen,
} from "./markierung";

/** Below this distance a press is a click on an element, above it a frame. */
export const ZIEH_MIN = 6;
const FELD_BREITE = 240;

interface Props {
  markierungen: Markierung[];
  onAendere: (neu: Markierung[]) => void;
  onFertig: () => void;
}

interface Punkt {
  x: number;
  y: number;
}

export function rahmenZwischen(a: Punkt, b: Punkt): Rahmen {
  return rahmenAus({
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  });
}

function stil(r: Rahmen): React.CSSProperties {
  return { left: r.x, top: r.y, width: r.b, height: r.h };
}

const FELD_HOEHE = 110;

/** Comment field below the mark (above it near the bottom edge), kept inside the window. */
function feldLage(r: Rahmen): React.CSSProperties {
  const left = Math.min(Math.max(r.x, 8), Math.max(8, innerWidth - FELD_BREITE - 8));
  const unten = r.y + r.h + 8;
  const top = unten + FELD_HOEHE <= innerHeight ? unten : Math.max(56, r.y - FELD_HOEHE - 8);
  return { left, top, width: FELD_BREITE };
}

/**
 * The marking layer: lies over the whole app and takes every pointer event, so nothing below
 * is triggered. Hover outlines the element, a click pins it, dragging draws a frame. Applet
 * frames are hit as a whole (their inside belongs to another document). Esc or "Fertig" end it.
 */
export function MarkierEbene({ markierungen, onAendere, onFertig }: Props) {
  const [sprache] = useAppSprache();
  const [hover, setHover] = useState<Rahmen | null>(null);
  const [start, setStart] = useState<Punkt | null>(null);
  const [zug, setZug] = useState<Rahmen | null>(null);
  const [aktiv, setAktiv] = useState<number | null>(null);
  const raf = useRef<number | null>(null);
  const punkt = useRef<Punkt | null>(null);

  useEffect(() => {
    const vorher = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = vorher;
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, []);

  function setzeHoverGleich(neu: Rahmen | null) {
    setHover((alt) => {
      if (alt === neu) return alt;
      if (alt && neu && alt.x === neu.x && alt.y === neu.y && alt.b === neu.b && alt.h === neu.h) return alt;
      return neu;
    });
  }

  function onPointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    // No focus change, no text selection below.
    e.preventDefault();
    setStart({ x: e.clientX, y: e.clientY });
    setAktiv(null);
  }

  function onPointerMove(e: React.PointerEvent) {
    const p = { x: e.clientX, y: e.clientY };
    punkt.current = p;
    if (raf.current !== null) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = null;
      const ziel = punkt.current;
      if (!ziel) return;
      if (start && Math.hypot(ziel.x - start.x, ziel.y - start.y) >= ZIEH_MIN) {
        setZug(rahmenZwischen(start, ziel));
        setzeHoverGleich(null);
        return;
      }
      const el = elementUnter(ziel.x, ziel.y);
      setzeHoverGleich(el ? rahmenAus(el.getBoundingClientRect()) : null);
    });
  }

  function onPointerUp(e: React.PointerEvent) {
    if (raf.current !== null) {
      cancelAnimationFrame(raf.current);
      raf.current = null;
    }
    if (!start) return;
    const p = { x: e.clientX, y: e.clientY };
    let neu: Markierung[] | null = null;
    if (Math.hypot(p.x - start.x, p.y - start.y) >= ZIEH_MIN) {
      const r = rahmenZwischen(start, p);
      neu = fuegeHinzu(markierungen, zielAusRahmen(r, elementUnter(r.x + r.b / 2, r.y + r.h / 2)));
    } else {
      const el = elementUnter(p.x, p.y);
      if (el) neu = fuegeHinzu(markierungen, zielAusElement(el));
    }
    setStart(null);
    setZug(null);
    if (neu && neu.length > markierungen.length) {
      onAendere(neu);
      setAktiv(neu.length);
    }
  }

  const offen = markierungen.find((m) => m.nr === aktiv) ?? null;

  return (
    <Dialog
      portal
      schleier={false}
      className="markier-ebene"
      label={uebersetze(sprache, "Stelle markieren", "Mark a spot")}
      onSchliessen={onFertig}
      {...{ [FEEDBACK_UI]: "" }}
    >
      <div
        className="markier-flaeche"
        data-testid="markier-flaeche"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
        onContextMenu={(e) => e.preventDefault()}
      />
      {hover && !zug && <div className="markier-hover" style={stil(hover)} />}
      {zug && <div className="markier-zug" style={stil(zug)} />}
      {markierungen.map((m) => (
        <div key={m.nr}>
          <div className="markier-rahmen" style={stil(m.rahmen)} />
          <button
            type="button"
            className="markier-nadel"
            style={{ left: m.rahmen.x, top: m.rahmen.y }}
            aria-label={uebersetze(
              sprache,
              `Markierung ${m.nr}${m.text ? `: ${m.text}` : ""}`,
              `Marker ${m.nr}${m.text ? `: ${m.text}` : ""}`,
            )}
            onClick={() => setAktiv(m.nr)}
          >
            {m.nr}
          </button>
        </div>
      ))}
      {offen && (
        <div className="markier-feld" style={feldLage(offen.rahmen)}>
          <textarea
            // Remount per mark so the cursor starts in the right field.
            key={offen.nr}
            autoFocus
            rows={2}
            value={offen.text}
            placeholder={uebersetze(
              sprache,
              `Was passt an Stelle ${offen.nr} nicht?`,
              `What's wrong at spot ${offen.nr}?`,
            )}
            aria-label={uebersetze(
              sprache,
              `Kommentar zu Markierung ${offen.nr}`,
              `Comment for marker ${offen.nr}`,
            )}
            onChange={(e) => onAendere(setzeText(markierungen, offen.nr, e.target.value))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                setAktiv(null);
              }
            }}
          />
          <div className="markier-feld-zeile">
            <button
              type="button"
              onClick={() => {
                onAendere(entferne(markierungen, offen.nr));
                setAktiv(null);
              }}
            >
              {uebersetze(sprache, "Löschen", "Delete")}
            </button>
            <button type="button" onClick={() => setAktiv(null)}>
              OK
            </button>
          </div>
        </div>
      )}
      <div className="markier-leiste">
        <span>
          {markierungen.length >= MARKIERUNGEN_MAX
            ? uebersetze(
                sprache,
                `Höchstens ${MARKIERUNGEN_MAX} Markierungen. Esc beendet.`,
                `Up to ${MARKIERUNGEN_MAX} markers. Esc to finish.`,
              )
            : uebersetze(
                sprache,
                "Klicken markiert ein Element, Ziehen einen Bereich. Esc beendet.",
                "Click to mark an element, drag to mark an area. Esc to finish.",
              )}
        </span>
        <button type="button" className="primaer" onClick={onFertig}>
          {uebersetze(sprache, "Fertig", "Done")}
        </button>
      </div>
    </Dialog>
  );
}
