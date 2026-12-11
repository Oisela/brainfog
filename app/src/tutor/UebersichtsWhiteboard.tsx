import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent as ReactWheelEvent } from "react";
import { neueId, tauriBrettApi, type BrettApi, type BrettEreignis } from "../brett/api";
import { EINHEIT } from "../brett/geometrie";
import { Text } from "../brett/karten";
import { eigenerText } from "../brett/stand";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import { eigeneFormel, strich, type Werkzeug } from "../brett/werkzeug";

export interface WbKachelItem {
  id: string;
  titel: string;
  untertitel?: string;
  gruppe: "links" | "mitte" | "rechts" | "spalte";
  x: number;
  y: number;
  breite: number;
  hervorgehoben?: boolean;
  onOeffnen?: () => void;
  oeffnenLabel?: string;
  inhalt: ReactNode;
}

export interface WbKante {
  id: string;
  von: string;
  nach: string;
  label?: string;
}

interface WbSpur {
  id: string;
  art: "stift" | "zeigen";
  punkte: Array<{ x: number; y: number }>;
}

interface WbPfeil {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface WbNotiz {
  id: string;
  art: "text" | "formel";
  x: number;
  y: number;
  inhalt: string;
}

interface WbSnapshot {
  pos: Record<string, { x: number; y: number }>;
  spuren: WbSpur[];
  pfeile: WbPfeil[];
  notizen: WbNotiz[];
}

const WERKZEUGE: ReadonlyArray<{ w: Werkzeug; name: string; symbol: SymbolName; tipp?: string }> = [
  { w: "schieben", name: "Auswählen und schieben", symbol: "zeiger", tipp: "Fläche ziehen = verschieben · Kachel-Kopf ziehen = Kachel bewegen" },
  { w: "zeigen", name: "Zeigen", symbol: "zeigen", tipp: "etwas einkreisen" },
  { w: "stift", name: "Stift", symbol: "stift", tipp: "frei aufs Whiteboard zeichnen" },
  { w: "text", name: "Text", symbol: "text", tipp: "auf die Fläche klicken und Notiz schreiben" },
  { w: "formel", name: "Formel (LaTeX)", symbol: "formel", tipp: "auf die Fläche klicken und LaTeX-Formel einfügen" },
  { w: "verbinden", name: "Verbinden", symbol: "verbinden", tipp: "Pfeil von einem Punkt zum anderen ziehen" },
  { w: "radierer", name: "Radierer", symbol: "radierer", tipp: "eigene Striche, Pfeile oder Notizen anklicken zum Löschen" },
];

function fangeZeiger(el: Element | null | undefined, pointerId: number): void {
  try {
    el?.setPointerCapture?.(pointerId);
  } catch {
    // WebKit / synthetic pointers may throw NotFoundError on inactive pointer IDs.
  }
}

function svgPfad(punkte: ReadonlyArray<{ x: number; y: number }>): string {
  if (punkte.length === 0) return "";
  if (punkte.length === 1) {
    const p = punkte[0];
    return `M ${p.x - 16} ${p.y} a 16 11 0 1 0 32 0 a 16 11 0 1 0 -32 0`;
  }
  return `M ${punkte[0].x.toFixed(1)} ${punkte[0].y.toFixed(1)} ` + punkte.slice(1).map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
}

/**
 * Genuine infinite, zoomable, pannable Brainfog Whiteboard surface with real `<SymbolBild />` toolbar
 * (select/move, point/lasso, pen, text, LaTeX formula, connect arrow, eraser, undo) and full-size tiles.
 * Used identically for both Lektion (`mindmap`) and Übung (`uebung_mindmap`).
 */
export function UebersichtsWhiteboard({
  titel,
  untertitel,
  modus,
  items,
  kanten = [],
  kopfRechts,
  brettId = null,
  api = tauriBrettApi,
}: {
  titel: string;
  untertitel: string;
  modus: "mindmap" | "uebung_mindmap";
  items: readonly WbKachelItem[];
  kanten?: readonly WbKante[];
  kopfRechts: ReactNode;
  brettId?: string | null;
  api?: Pick<BrettApi, "anhaengen">;
}) {
  const flaecheRef = useRef<HTMLDivElement>(null);
  const schreibeBrett = useCallback(
    (ereignis: BrettEreignis | null) => {
      if (!brettId || !ereignis) return;
      void api.anhaengen(brettId, ereignis).catch(() => {});
    },
    [api, brettId],
  );
  const [werkzeug, setWerkzeug] = useState<Werkzeug>("schieben");
  const [cam, setCam] = useState<{ x: number; y: number; zoom: number }>({ x: 32, y: 28, zoom: 0.65 });
  const [pos, setPos] = useState<Record<string, { x: number; y: number }>>(() =>
    Object.fromEntries(items.map((it) => [it.id, { x: it.x, y: it.y }])),
  );
  const [spuren, setSpuren] = useState<WbSpur[]>([]);
  const [pfeile, setPfeile] = useState<WbPfeil[]>([]);
  const [notizen, setNotizen] = useState<WbNotiz[]>([]);
  const [verlauf, setVerlauf] = useState<WbSnapshot[]>([]);
  const [aktSpur, setAktSpur] = useState<WbSpur | null>(null);
  const [aktPfeil, setAktPfeil] = useState<WbPfeil | null>(null);

  const ziehRef = useRef<
    | { art: "pan"; startX: number; startY: number; camX: number; camY: number }
    | { art: "kachel"; id: string; startX: number; startY: number; origX: number; origY: number }
    | null
  >(null);

  // Sync new item ids if board switches between Lektion and Übung
  useEffect(() => {
    setPos((alt) => {
      const neu: Record<string, { x: number; y: number }> = {};
      for (const it of items) {
        neu[it.id] = alt[it.id] ?? { x: it.x, y: it.y };
      }
      return neu;
    });
  }, [items]);

  const merkeSnapshot = useCallback(() => {
    setVerlauf((v) => [...v.slice(-24), { pos: { ...pos }, spuren: [...spuren], pfeile: [...pfeile], notizen: [...notizen] }]);
  }, [pos, spuren, pfeile, notizen]);

  const rueckgaengig = useCallback(() => {
    setVerlauf((v) => {
      if (v.length === 0) return v;
      const letzter = v[v.length - 1];
      setPos(letzter.pos);
      setSpuren(letzter.spuren);
      setPfeile(letzter.pfeile);
      setNotizen(letzter.notizen);
      return v.slice(0, -1);
    });
  }, []);

  // Compute bounding box of all tiles and fit cleanly into viewport
  const allesZeigen = useCallback(() => {
    const el = flaecheRef.current;
    if (!el || items.length === 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const it of items) {
      const p = pos[it.id] ?? { x: it.x, y: it.y };
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + it.breite);
      maxY = Math.max(maxY, p.y + 420);
    }
    const weltB = Math.max(400, maxX - minX + 80);
    const weltH = Math.max(400, maxY - minY + 120);
    const zoom = Math.max(0.36, Math.min(0.95, Math.min(rect.width / weltB, rect.height / weltH)));
    const x = (rect.width - (maxX - minX) * zoom) / 2 - minX * zoom;
    const y = Math.max(24, (rect.height - (maxY - minY) * zoom) / 2 - minY * zoom);
    setCam({ x, y, zoom });
  }, [items, pos]);

  // Fit on initial open
  useEffect(() => {
    const t = window.setTimeout(allesZeigen, 40);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modus]);

  // Esc resets tool back to pointer (Brainfog standard)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setWerkzeug("schieben");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          e.preventDefault();
          rueckgaengig();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rueckgaengig]);

  const zuWelt = (clientX: number, clientY: number) => {
    const r = flaecheRef.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return {
      x: (clientX - r.left - cam.x) / cam.zoom,
      y: (clientY - r.top - cam.y) / cam.zoom,
    };
  };

  const zoomeUmFaktor = (faktor: number, ankerX?: number, ankerY?: number) => {
    const r = flaecheRef.current?.getBoundingClientRect();
    const cx = ankerX ?? (r ? r.width / 2 : 400);
    const cy = ankerY ?? (r ? r.height / 2 : 300);
    setCam((alt) => {
      const neuZoom = Math.max(0.3, Math.min(1.8, Number((alt.zoom * faktor).toFixed(3))));
      const verhaeltnis = neuZoom / alt.zoom;
      return {
        zoom: neuZoom,
        x: cx - (cx - alt.x) * verhaeltnis,
        y: cy - (cy - alt.y) * verhaeltnis,
      };
    });
  };

  const beiMausrad = (e: ReactWheelEvent<HTMLDivElement>) => {
    // Ctrl+wheel or wheel on canvas zooms cleanly around pointer; plain wheel with Shift pans horizontally
    const ziel = e.target as HTMLElement | null;
    if (ziel?.closest("input, textarea, select")) return;
    if (e.ctrlKey || e.metaKey || !ziel?.closest(".sf-wb-echt-kachel-inhalt")) {
      e.preventDefault();
      const r = flaecheRef.current?.getBoundingClientRect();
      const ax = r ? e.clientX - r.left : undefined;
      const ay = r ? e.clientY - r.top : undefined;
      const faktor = e.deltaY < 0 ? 1.1 : 0.91;
      zoomeUmFaktor(faktor, ax, ay);
    }
  };

  const beiFlacheDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    const ziel = e.target as HTMLElement | null;

    // Middle-click or pointer tool on empty background -> pan the whiteboard
    if (e.button === 1 || (werkzeug === "schieben" && !ziel?.closest(".sf-wb-echt-kachel, .sf-wb-notiz"))) {
      e.preventDefault();
      fangeZeiger(e.currentTarget, e.pointerId);
      ziehRef.current = { art: "pan", startX: e.clientX, startY: e.clientY, camX: cam.x, camY: cam.y };
      return;
    }

    if (werkzeug === "stift" || werkzeug === "zeigen") {
      e.preventDefault();
      fangeZeiger(e.currentTarget, e.pointerId);
      const p = zuWelt(e.clientX, e.clientY);
      setAktSpur({ id: neueId(), art: werkzeug, punkte: [p] });
      return;
    }

    if (werkzeug === "verbinden") {
      e.preventDefault();
      fangeZeiger(e.currentTarget, e.pointerId);
      const p = zuWelt(e.clientX, e.clientY);
      setAktPfeil({ id: neueId(), x1: p.x, y1: p.y, x2: p.x, y2: p.y });
      return;
    }

    if ((werkzeug === "text" || werkzeug === "formel") && !ziel?.closest("input, textarea, button")) {
      e.preventDefault();
      const p = zuWelt(e.clientX, e.clientY);
      const id = neueId();
      const inhalt = werkzeug === "formel" ? "\\tan(\\alpha_B) = \\frac{n_2}{n_1}" : "Eigene Notiz …";
      merkeSnapshot();
      setNotizen((prev) => [
        ...prev,
        {
          id,
          art: werkzeug,
          x: p.x,
          y: p.y,
          inhalt,
        },
      ]);
      schreibeBrett(
        werkzeug === "formel" ? eigeneFormel(inhalt, p.x, p.y, id) : eigenerText(inhalt, p.x, p.y, id),
      );
      setWerkzeug("schieben");
    }
  };

  const beiFlacheMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const z = ziehRef.current;
    if (z?.art === "pan") {
      setCam((alt) => ({ ...alt, x: z.camX + (e.clientX - z.startX), y: z.camY + (e.clientY - z.startY) }));
      return;
    }
    if (z?.art === "kachel") {
      const dx = (e.clientX - z.startX) / cam.zoom;
      const dy = (e.clientY - z.startY) / cam.zoom;
      setPos((alt) => ({ ...alt, [z.id]: { x: z.origX + dx, y: z.origY + dy } }));
      return;
    }
    if (aktSpur) {
      const p = zuWelt(e.clientX, e.clientY);
      setAktSpur((s) => {
        if (!s) return s;
        const letzter = s.punkte[s.punkte.length - 1];
        if (letzter && Math.hypot(p.x - letzter.x, p.y - letzter.y) < 3) return s;
        return { ...s, punkte: [...s.punkte, p] };
      });
      return;
    }
    if (aktPfeil) {
      const p = zuWelt(e.clientX, e.clientY);
      setAktPfeil((pf) => (pf ? { ...pf, x2: p.x, y2: p.y } : pf));
    }
  };

  const beiFlacheUp = () => {
    ziehRef.current = null;
    if (aktSpur) {
      merkeSnapshot();
      setSpuren((prev) => [...prev, aktSpur]);
      schreibeBrett(
        strich(
          aktSpur.punkte.map((pt) => [pt.x, pt.y]),
          aktSpur.id,
        ),
      );
      setAktSpur(null);
    }
    if (aktPfeil) {
      if (Math.hypot(aktPfeil.x2 - aktPfeil.x1, aktPfeil.y2 - aktPfeil.y1) > 12) {
        merkeSnapshot();
        setPfeile((prev) => [...prev, aktPfeil]);
        schreibeBrett({
          art: "brett_lege",
          wer: "ich",
          element: {
            art: "pfeil",
            id: aktPfeil.id,
            von: [Math.round(aktPfeil.x1 / EINHEIT), Math.round(aktPfeil.y1 / EINHEIT)],
            nach: [Math.round(aktPfeil.x2 / EINHEIT), Math.round(aktPfeil.y2 / EINHEIT)],
            spitze: true,
          },
        });
      }
      setAktPfeil(null);
    }
  };

  const starteKachelZiehen = (e: ReactPointerEvent<HTMLElement>, id: string) => {
    if (werkzeug !== "schieben" || e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest("button")) return;
    e.stopPropagation();
    e.preventDefault();
    merkeSnapshot();
    const cur = pos[id] ?? { x: 0, y: 0 };
    ziehRef.current = { art: "kachel", id, startX: e.clientX, startY: e.clientY, origX: cur.x, origY: cur.y };
  };

  const loescheSpur = (id: string) => {
    if (werkzeug !== "radierer") return;
    merkeSnapshot();
    setSpuren((prev) => prev.filter((s) => s.id !== id));
    schreibeBrett({ art: "brett_weg", wer: "ich", id });
  };

  const loeschePfeil = (id: string) => {
    if (werkzeug !== "radierer") return;
    merkeSnapshot();
    setPfeile((prev) => prev.filter((p) => p.id !== id));
    schreibeBrett({ art: "brett_weg", wer: "ich", id });
  };

  const loescheNotiz = (id: string) => {
    if (werkzeug !== "radierer") return;
    merkeSnapshot();
    setNotizen((prev) => prev.filter((n) => n.id !== id));
    schreibeBrett({ art: "brett_weg", wer: "ich", id });
  };

  const zoomProzent = Math.round(cam.zoom * 100);
  const kartenMap = new Map(items.map((it) => [it.id, it]));

  return (
    <section
      className="sf-seite sf-spalte sf-wb-echt-seite"
      data-testid="struktur-flaeche"
      data-modus={modus}
      aria-label={titel}
    >
      {/* Echter Whiteboard-Kopf mit nativen Brainfog-Werkzeugsymbolen, Zoom & Aktionen */}
      <header className="sf-kopf sf-wb-echt-kopf">
        <div className="sf-kopf-links">
          <span className="sf-pille">{titel}</span>
          <div className="sf-zoom-inline" aria-label="Whiteboard-Zoom">
            <button type="button" className="sf-mini" aria-label="Verkleinern" onClick={() => zoomeUmFaktor(0.85)}>
              −
            </button>
            <button
              type="button"
              className="sf-zoom-wert"
              title="Auf 100 % setzen"
              onClick={() => setCam((c) => ({ ...c, zoom: 1 }))}
            >
              {zoomProzent} %
            </button>
            <button type="button" className="sf-mini" aria-label="Vergrößern" onClick={() => zoomeUmFaktor(1.18)}>
              +
            </button>
            <button type="button" className="sf-btn" title="Alle Kacheln komplett ins Bild einpassen" onClick={allesZeigen}>
              Alles
            </button>
          </div>
        </div>

        {/* Echte Brainfog-Whiteboard-Werkzeuge mit nativen SymbolBild-Icons */}
        <div className="sf-wb-werkzeuge" role="toolbar" aria-label="Whiteboard-Werkzeuge" data-testid="wb-werkzeuge">
          {WERKZEUGE.map(({ w, name, symbol, tipp }) => (
            <button
              key={w}
              type="button"
              className={`sf-wb-tool${werkzeug === w ? " aktiv" : ""}`}
              aria-pressed={werkzeug === w}
              aria-label={name}
              title={tipp ? `${name}: ${tipp}` : name}
              onClick={() => setWerkzeug((alt) => (alt === w ? "schieben" : w))}
            >
              <SymbolBild name={symbol} />
            </button>
          ))}
          <span className="sf-wb-tool-trenner" aria-hidden="true" />
          <button
            type="button"
            className="sf-wb-tool"
            disabled={verlauf.length === 0}
            aria-label="Rückgängig"
            title="Rückgängig (Strg+Z)"
            onClick={rueckgaengig}
          >
            <SymbolBild name="zurueck" />
          </button>
        </div>

        <div className="sf-kopf-rechts">{kopfRechts}</div>
      </header>

      {/* Unendliche, zoom- und verschiebbare Whiteboard-Fläche */}
      <div
        ref={flaecheRef}
        className={`sf-wb-echt-flaeche werkzeug-${werkzeug}`}
        data-testid="wb-unendlich-flaeche"
        onWheel={beiMausrad}
        onPointerDown={beiFlacheDown}
        onPointerMove={beiFlacheMove}
        onPointerUp={beiFlacheUp}
        onPointerCancel={beiFlacheUp}
        style={{
          backgroundPosition: `${cam.x}px ${cam.y}px`,
          backgroundSize: `${Math.max(10, 22 * cam.zoom)}px ${Math.max(10, 22 * cam.zoom)}px`,
        }}
      >
        <div className="sf-wb-echt-hinweis" aria-hidden="true">
          <span>{untertitel}</span>
          <span>·</span>
          <span>Ziehen = verschieben · Mausrad = Zoom · Kachel-Kopf ziehen = anordnen</span>
        </div>

        {/* Welt-Koordinaten-Ebene (Kamera-Transform) */}
        <div
          className="sf-wb-welt"
          style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})` }}
        >
          {/* Strukturelle Verbindungen zwischen Kacheln (in Welt-Koordinaten) */}
          <svg className="sf-wb-welt-svg" aria-hidden="true">
            <defs>
              <marker id="sf-wb-pfeilspitze" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" className="sf-wb-pfeil-fill" />
              </marker>
            </defs>
            {kanten.map((k) => {
              const a = kartenMap.get(k.von);
              const b = kartenMap.get(k.nach);
              if (!a || !b) return null;
              const pa = pos[a.id] ?? { x: a.x, y: a.y };
              const pb = pos[b.id] ?? { x: b.x, y: b.y };
              const ax = pa.x + a.breite / 2;
              const ay = pa.y + 120;
              const bx = pb.x + b.breite / 2;
              const by = pb.y + 120;
              const mx = (ax + bx) / 2;
              return (
                <g key={k.id}>
                  <path
                    className="sf-wb-welt-kante"
                    d={`M ${ax} ${ay} L ${mx} ${ay} L ${mx} ${by} L ${bx} ${by}`}
                    markerEnd="url(#sf-wb-pfeilspitze)"
                  />
                  {k.label && (
                    <text x={mx} y={(ay + by) / 2 - 8} textAnchor="middle" className="sf-wb-welt-kante-label">
                      {k.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Echte vollformatige Kacheln auf der unendlichen Fläche */}
          {items.map((it) => {
            const p = pos[it.id] ?? { x: it.x, y: it.y };
            return (
              <article
                key={it.id}
                data-testid={`wb-karte-${it.id}`}
                data-wb-gruppe={it.gruppe}
                className={`sf-wb-echt-kachel${it.hervorgehoben ? " hervorgehoben" : ""}`}
                style={{ left: `${p.x}px`, top: `${p.y}px`, width: `${it.breite}px` }}
              >
                <header
                  className="sf-wb-echt-kachel-kopf"
                  onPointerDown={(e) => starteKachelZiehen(e, it.id)}
                  title="Ziehen zum Verschieben auf dem Whiteboard"
                >
                  <div className="sf-wb-echt-kachel-titel">
                    <strong>{it.titel}</strong>
                    {it.untertitel && <span className="sf-meta">{it.untertitel}</span>}
                  </div>
                  {it.onOeffnen && (
                    <button type="button" className="sf-btn" onClick={it.onOeffnen}>
                      {it.oeffnenLabel ?? "Öffnen →"}
                    </button>
                  )}
                </header>
                <div className="sf-wb-echt-kachel-inhalt">{it.inhalt}</div>
              </article>
            );
          })}

          {/* Eigene abgelegte Text- & Formel-Notizen */}
          {notizen.map((n) => (
            <div
              key={n.id}
              className={`sf-wb-notiz${n.art === "formel" ? " formel" : ""}${werkzeug === "radierer" ? " radierbar" : ""}`}
              style={{ left: `${n.x}px`, top: `${n.y}px` }}
              onClick={() => loescheNotiz(n.id)}
            >
              {n.art === "formel" ? (
                <>
                  <div className="sf-wb-notiz-formel">
                    <Text text={`$${n.inhalt}$`} />
                  </div>
                  <input
                    type="text"
                    aria-label="LaTeX-Formel bearbeiten"
                    value={n.inhalt}
                    onChange={(e) =>
                      setNotizen((prev) => prev.map((x) => (x.id === n.id ? { ...x, inhalt: e.target.value } : x)))
                    }
                    onBlur={(e) => {
                      const t = e.target.value.trim().replace(/^\$([^]*)\$$/, "$1").trim();
                      if (t) schreibeBrett({ art: "brett_aendere", wer: "ich", id: n.id, felder: { formel: `$${t}$` } });
                    }}
                  />
                </>
              ) : (
                <textarea
                  aria-label="Whiteboard-Notiz"
                  rows={3}
                  value={n.inhalt}
                  onChange={(e) =>
                    setNotizen((prev) => prev.map((x) => (x.id === n.id ? { ...x, inhalt: e.target.value } : x)))
                  }
                  onBlur={(e) => {
                    const t = e.target.value.trim();
                    if (t) schreibeBrett({ art: "brett_aendere", wer: "ich", id: n.id, felder: { text: t } });
                  }}
                />
              )}
            </div>
          ))}

          {/* Freihand-Stift, Zeigen-Lasso & Verbindungs-Pfeile ÜBER den Kacheln */}
          <svg className="sf-wb-welt-svg sf-wb-overlay-svg" aria-hidden="true">
            {spuren.map((s) => (
              <path
                key={s.id}
                d={svgPfad(s.punkte)}
                className={`sf-wb-spur sf-wb-spur-${s.art}${werkzeug === "radierer" ? " radierbar" : ""}`}
                onClick={() => loescheSpur(s.id)}
              />
            ))}
            {aktSpur && <path d={svgPfad(aktSpur.punkte)} className={`sf-wb-spur sf-wb-spur-${aktSpur.art}`} />}
            {pfeile.map((pf) => (
              <line
                key={pf.id}
                x1={pf.x1}
                y1={pf.y1}
                x2={pf.x2}
                y2={pf.y2}
                className={`sf-wb-pfeil${werkzeug === "radierer" ? " radierbar" : ""}`}
                markerEnd="url(#sf-wb-pfeilspitze)"
                onClick={() => loeschePfeil(pf.id)}
              />
            ))}
            {aktPfeil && (
              <line
                x1={aktPfeil.x1}
                y1={aktPfeil.y1}
                x2={aktPfeil.x2}
                y2={aktPfeil.y2}
                className="sf-wb-pfeil"
                markerEnd="url(#sf-wb-pfeilspitze)"
              />
            )}
          </svg>
        </div>
      </div>
    </section>
  );
}
