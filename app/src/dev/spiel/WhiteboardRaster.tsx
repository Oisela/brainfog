import { useEffect, useMemo, useState } from "react";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { BrettFlaeche } from "../../brett/BrettFlaeche";
import type { Kiste } from "../../brett/geometrie";
import { explorerApi } from "../../explorer/api";
import { HansLeiste } from "../../tutor/frei/HansLeiste";
import { brettStand, rasterSpiel, STARTGROESSE, useRasterSpiel } from "./raster-stand";
import "./spiel.css";

const EINHEIT = 10;

/**
 * Free place for a new tile of size b×h (units) next to the tiles already there: tried row by row on a
 * 2-unit raster, first spot where it overlaps nothing (with a gap). shortcut: linear scan, fine for a
 * sketch; the real one belongs in lern-core so tutor and MCP place alike.
 */
export function freierPlatz(belegt: readonly { x: number; y: number; b: number; h: number }[], b: number, h: number, abstand = 3) {
  const frei = (x: number, y: number) =>
    belegt.every((k) => x + b + abstand <= k.x || k.x + k.b + abstand <= x || y + h + abstand <= k.y || k.y + k.h + abstand <= y);
  for (let y = 2; y < 400; y += 2) for (let x = 2; x <= 140 - b; x += 2) if (frei(x, y)) return { x, y };
  return { x: 2, y: 400 };
}

const kisteVon = (el: BrettLiegend) => ("b" in el && "h" in el && typeof el.h === "number" ? { x: el.x, y: el.y, b: el.b ?? 0, h: el.h } : null);

/** DEV sketch v2: the real board with two coloured grids, the real floating tutor on top (16. 12.). */
export function WhiteboardRaster() {
  const s = useRasterSpiel();
  const stand = useMemo(() => brettStand(s.elemente, s.zeilen), [s.elemente, s.zeilen]);

  // The test vault's optics PDF, so the PDF tile shows a real page beside the exercise grid.
  useEffect(() => {
    let aktuell = true;
    (async () => {
      for (const v of (await explorerApi.vaults()).filter((v) => v.pfad)) {
        const d = (await explorerApi.baum(v.id)).dateien.find((x) => x.pfad.toLowerCase().endsWith(".pdf"));
        if (d && aktuell) {
          rasterSpiel.setze({ elemente: rasterSpiel.stand().elemente.map((e) => (e.art === "pdf" ? { ...e, ziel: d.kennung } : e)) });
          return;
        }
      }
    })().catch(() => {});
    return () => {
      aktuell = false;
    };
  }, []);

  const neueKachel = () => {
    const belegt = s.elemente.filter((e) => e.art !== "gruppe").map(kisteVon).filter((k) => k !== null);
    const { x, y } = freierPlatz(belegt, STARTGROESSE.tafel.b, 20);
    const el: BrettLiegend = { art: "text", id: `neu-${Date.now()}`, wer: "tutor", text: "Neue Kachel: die App hat diesen freien Platz gerechnet.", b: 40, x, y };
    rasterSpiel.setze({ elemente: [...s.elemente, el], zeiger: el.id, blase: "Hier ist Platz, nichts überlappt." });
  };

  return (
    <div className="spiel-seite" aria-label="Skizze Whiteboard-Raster">
      <header className="spiel-kopf">
        <strong>Skizze v2: echtes Whiteboard mit Rastern</strong>
        <span className="gedaempft">gespielte Daten · Kacheln ziehen und an der Ecke größer ziehen · nichts wird gespeichert</span>
        <button type="button" onClick={neueKachel}>
          Neue Kachel legen
        </button>
        <button type="button" onClick={rasterSpiel.schliesse}>
          Zurück zur App
        </button>
      </header>
      <div className="spiel-brett">
        <BrettFlaeche stand={stand} aendern={rasterSpiel.aendern} dazu={(kisten) => <SpielEbene kisten={kisten} />} />
      </div>
      <HansLeiste ansicht="tutor" fach={null} blatt={null} />
    </div>
  );
}

// Tiles without a fixed size (formula, calculation) have no box until measured: read the drawn one.
function kiste(kisten: Map<string, Kiste>, id: string | null): Kiste | undefined {
  if (!id) return undefined;
  const k = kisten.get(id);
  if (k) return k;
  const el = document.querySelector<HTMLElement>(`.spiel-brett [data-id="${id}"]`);
  return el ? { x: el.offsetLeft, y: el.offsetTop, b: el.offsetWidth, h: el.offsetHeight } : undefined;
}

/** Pointer, veil and note on the board; subscribes itself, since the board keeps its layer as drawn. */
function SpielEbene({ kisten }: { kisten: Map<string, Kiste> }) {
  const s = useRasterSpiel();
  const [, neuZeichnen] = useState(0);
  const z = kiste(kisten, s.zeiger);
  const l = kiste(kisten, s.laedt);
  const n = kiste(kisten, s.zettel?.an ?? null);
  const fehlt = (s.zeiger && !z) || (s.laedt && !l) || (s.zettel && !n);
  // Measure again until the board has drawn the tiles the overlays point at.
  useEffect(() => {
    if (!fehlt) return;
    const t = window.setTimeout(() => neuZeichnen((x) => x + 1), 150);
    return () => window.clearTimeout(t);
  });
  return (
    <>
      {l && (
        <div className="spiel-schleier" style={{ left: l.x, top: l.y, width: l.b, height: l.h }} role="status">
          <span>Tutor baut die Kachel neu …</span>
          <i aria-hidden="true" />
        </div>
      )}
      {n && s.zettel && (
        <div className="spiel-zettel" style={{ left: n.x + n.b + EINHEIT, top: n.y }}>
          {s.zettel.text}
        </div>
      )}
      {z && (
        <div className="spiel-zeiger" style={{ left: z.x + z.b - 2 * EINHEIT, top: z.y + EINHEIT }}>
          <svg viewBox="0 0 20 20" width="22" height="22" aria-hidden="true">
            <path d="M2 2 L2 16 L6 12 L9 18 L11 17 L8 11 L14 11 Z" />
          </svg>
          {s.blase && <span className="spiel-blase">{s.blase}</span>}
        </div>
      )}
    </>
  );
}
