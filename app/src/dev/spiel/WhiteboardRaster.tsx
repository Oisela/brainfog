import { useEffect, useMemo, useState } from "react";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { BrettFlaeche } from "../../brett/BrettFlaeche";
import type { Kiste } from "../../brett/geometrie";
import { explorerApi } from "../../explorer/api";
import { Miniatur } from "../../brett/kacheln/Whiteboard";
import { Markdown } from "../../markdown/Markdown";
import { LatexArbeitsplatz, LatexKarte } from "../../schreiben/latex/LatexArbeitsplatz";
import { HansLeiste } from "../../tutor/frei/HansLeiste";
import { alsSeite, ARTEN, MINIS, PLANUNG, PROTOKOLL, PROTOKOLL_QUELLE, UEBERSICHT } from "./bretter";
import { KACHEL_ARTEN, naechsterFreierPlatz, plaetze } from "./raster";
import { brettStand, rasterSpiel, useRasterSpiel, type SpielAnsicht } from "./raster-stand";
import "./spiel.css";

const EINHEIT = 10;

const innen = (e: BrettLiegend, g: BrettLiegend) => {
  const [a, r] = [kisteVon(e), kisteVon(g)];
  return !!a && !!r && e.id !== g.id && a.x >= r.x && a.y >= r.y && a.x + a.b <= r.x + r.b && a.y + a.h <= r.y + r.h;
};

const kisteVon = (el: BrettLiegend) => ("b" in el && "h" in el && typeof el.h === "number" ? { x: el.x, y: el.y, b: el.b ?? 0, h: el.h } : null);

/** DEV sketch v2: the real board with two coloured grids, the real floating tutor on top (16. 12.). */
const ANSICHTEN: { id: SpielAnsicht; name: string }[] = [
  { id: "stunde", name: "Lernstunde" },
  { id: "uebersicht", name: "Übersicht T4" },
  { id: "planung", name: "Planung" },
  { id: "protokoll", name: "Protokoll (LaTeX)" },
  { id: "arten", name: "Kachel-Arten" },
];
const ANDERE = { uebersicht: UEBERSICHT, planung: PLANUNG, protokoll: PROTOKOLL, arten: ARTEN } as const;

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

  // The tutor orders "3×2" with the tile kinds it needs; the app computes the places and finds room.
  const bestelle = () => {
    const arten = ["tafel", "applet", "formel", "frage", "rechnung", "tafel"] as const;
    const belegt = s.elemente.filter((e) => e.art === "gruppe" || !s.elemente.some((g) => g.art === "gruppe" && innen(e, g))).map(kisteVon).filter((k) => k !== null);
    const probe = plaetze(0, 0, 3, arten.map((a) => KACHEL_ARTEN[a]));
    const ort = naechsterFreierPlatz(belegt, probe.rahmen.b, probe.rahmen.h, 2, 2, 4);
    const p = plaetze(ort.x, ort.y, 3, arten.map((a) => KACHEL_ARTEN[a]));
    const id = `g-neu-${Date.now()}`;
    const kacheln: BrettLiegend[] = arten.map((a, i) => ({ art: "kasten", id: `${id}-${i}`, wer: "tutor", titel: `${KACHEL_ARTEN[a].name} · wird gebaut`, ...p.zellen[i], b: KACHEL_ARTEN[a].b, h: KACHEL_ARTEN[a].h }) as BrettLiegend);
    rasterSpiel.setze({
      elemente: [...s.elemente, { art: "gruppe", id, wer: "tutor", farbe: "lila", titel: "Interferenz · Raster 3×2", ...p.rahmen }, ...kacheln],
      plaetze: { ...s.plaetze, [id]: p.zellen.map((z) => ({ ...z, x: z.x - p.rahmen.x, y: z.y - p.rahmen.y })) },
      zeiger: id,
      blase: "Ich brauche 6 Plätze: Raster 3×2.",
    });
  };

  return (
    <div className="spiel-seite" aria-label="Skizze Whiteboard-Raster">
      <header className="spiel-kopf">
        <strong>Skizze v4</strong>
        <nav className="reiter" role="tablist" aria-label="Whiteboards der Skizze">
          {ANSICHTEN.map((a) => (
            <button key={a.id} type="button" role="tab" aria-selected={s.ansicht === a.id} onClick={() => rasterSpiel.setze({ ansicht: a.id, latex: null })}>
              {a.name}
            </button>
          ))}
        </nav>
        <span className="gedaempft">gespielte Daten · nichts wird gespeichert</span>
        {s.ansicht === "stunde" && (
          <>
            <button type="button" onClick={bestelle}>
              Tutor bestellt Raster 3×2
            </button>
            <button type="button" aria-pressed={!s.ueberlappen} onClick={() => rasterSpiel.setze({ ueberlappen: !s.ueberlappen })} title="Aus: was du auf eine Kachel fallen lässt, weicht auf den nächsten freien Platz aus">
              {s.ueberlappen ? "Überlappen erlaubt" : "Nichts überlappt"}
            </button>
          </>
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
            whiteboard={<Miniatur stand={{ ...PROTOKOLL, elemente: s.andere.protokoll ?? PROTOKOLL.elemente }} />}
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
      {s.elemente.flatMap((g) =>
        g.art === "gruppe"
          ? (s.plaetze[g.id] ?? []).map((z, i) => (
              <div key={`${g.id}-${i}`} className="spiel-platz" style={{ left: (g.x + z.x) * EINHEIT, top: (g.y + z.y) * EINHEIT, width: z.b * EINHEIT, height: z.h * EINHEIT }} aria-hidden="true" />
            ))
          : [],
      )}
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
export function LatexSeite({ tex }: { tex: string }) {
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
