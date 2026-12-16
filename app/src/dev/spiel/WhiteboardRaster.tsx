import { useEffect, useMemo, useState } from "react";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { BrettFlaeche } from "../../brett/BrettFlaeche";
import type { Kiste } from "../../brett/geometrie";
import { explorerApi } from "../../explorer/api";
import { Miniatur } from "../../brett/kacheln/Whiteboard";
import { Markdown } from "../../markdown/Markdown";
import { LatexArbeitsplatz, LatexKarte } from "../../schreiben/latex/LatexArbeitsplatz";
import { HansLeiste } from "../../tutor/frei/HansLeiste";
import { alsSeite, MINIS, PLANUNG, PROTOKOLL, PROTOKOLL_QUELLE, UEBERSICHT } from "./bretter";
import { brettStand, rasterSpiel, STARTGROESSE, useRasterSpiel, type SpielAnsicht } from "./raster-stand";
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
const ANSICHTEN: { id: SpielAnsicht; name: string }[] = [
  { id: "stunde", name: "Lernstunde" },
  { id: "uebersicht", name: "Übersicht T4" },
  { id: "planung", name: "Planung" },
  { id: "protokoll", name: "Protokoll (LaTeX)" },
];
const ANDERE = { uebersicht: UEBERSICHT, planung: PLANUNG, protokoll: PROTOKOLL } as const;

export function WhiteboardRaster() {
  const s = useRasterSpiel();
  const stand = useMemo(() => {
    if (s.ansicht === "stunde") return brettStand(s.elemente, s.zeilen);
    const b = ANDERE[s.ansicht];
    return { ...b, elemente: s.andere[s.ansicht] ?? b.elemente };
  }, [s.ansicht, s.andere, s.elemente, s.zeilen]);
  const aendern = s.ansicht === "stunde" ? rasterSpiel.aendern : rasterSpiel.aendernIn(s.ansicht, ANDERE[s.ansicht].elemente);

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
        <strong>Skizze v3</strong>
        <nav className="reiter" role="tablist" aria-label="Whiteboards der Skizze">
          {ANSICHTEN.map((a) => (
            <button key={a.id} type="button" role="tab" aria-selected={s.ansicht === a.id} onClick={() => rasterSpiel.setze({ ansicht: a.id, latex: null })}>
              {a.name}
            </button>
          ))}
        </nav>
        <span className="gedaempft">gespielte Daten · nichts wird gespeichert</span>
        {s.ansicht === "stunde" && (
          <button type="button" onClick={neueKachel}>
            Neue Kachel legen
          </button>
        )}
        <button type="button" onClick={rasterSpiel.schliesse}>
          Zurück zur App
        </button>
      </header>
      <div className="spiel-brett">
        <BrettFlaeche key={s.ansicht} stand={stand} aendern={aendern} dazu={(kisten) => (s.ansicht === "stunde" ? <SpielEbene kisten={kisten} /> : <VorschauEbene kisten={kisten} />)} />
        {s.latex && (
          <LatexArbeitsplatz
            titel="Protokoll 1 · Michelson-Interferometer"
            quelle={PROTOKOLL_QUELLE}
            aendern={(t) => rasterSpiel.setze({ quelle: t })}
            vorschau={<LatexSeite tex={s.quelle || PROTOKOLL_QUELLE} />}
            status="übersetzt vor 1 s · 1 Seite"
            von={s.latex}
            zu={() => rasterSpiel.setze({ latex: null })}
          />
        )}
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

/** One A4 page of the compiled project; in the sketch a rough rendering of the source. */
function LatexSeite({ tex }: { tex: string }) {
  return (
    <div className="spiel-a4">
      <Markdown text={alsSeite(tex)} />
    </div>
  );
}

/** Previews of other boards inside their boxes, and the LaTeX card on the report board. */
function VorschauEbene({ kisten }: { kisten: Map<string, Kiste> }) {
  const s = useRasterSpiel();
  const [, neuZeichnen] = useState(0);
  const ids = [...Object.keys(MINIS), "l-tex"].filter((id) => document.querySelector(`.spiel-brett [data-id="${id}"]`));
  const plaetze = ids.map((id) => [id, kiste(kisten, id)] as const).filter((p): p is readonly [string, Kiste] => !!p[1]);
  useEffect(() => {
    if (plaetze.length) return;
    const t = window.setTimeout(() => neuZeichnen((x) => x + 1), 150);
    return () => window.clearTimeout(t);
  });
  return (
    <>
      {plaetze.map(([id, k]) =>
        id === "l-tex" ? (
          <div key={id} className="spiel-auf-kasten" style={{ left: k.x, top: k.y, width: k.b, height: k.h }} onPointerDown={(e) => e.stopPropagation()}>
            <LatexKarte titel="Protokoll 1" seite={<LatexSeite tex={s.quelle || PROTOKOLL_QUELLE} />} stand="vor 1 s übersetzt" oeffne={(von) => rasterSpiel.setze({ latex: von })} />
          </div>
        ) : (
          <div key={id} className="spiel-mini" style={{ left: k.x + EINHEIT, top: k.y + 3 * EINHEIT, width: k.b - 2 * EINHEIT, height: k.h - 4 * EINHEIT }}>
            <Miniatur stand={MINIS[id]} />
          </div>
        ),
      )}
    </>
  );
}
