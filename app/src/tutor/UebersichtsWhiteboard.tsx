import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent as ReactWheelEvent } from "react";
import { neueId, tauriBrettApi, type BrettApi, type BrettEreignis } from "../brett/api";
import { EINHEIT } from "../brett/geometrie";
import { Text } from "../brett/karten";
import { eigenerText } from "../brett/stand";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import { istAltGr } from "../layout/tastatur";
import { eigeneFormel, strich, type Werkzeug } from "../brett/werkzeug";
import { strukturBus, type WbNotiz, type WbPfeil, type WbSpur } from "./strukturBus";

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

interface WbSnapshot {
  pos: Record<string, { x: number; y: number }>;
  spuren: WbSpur[];
  pfeile: WbPfeil[];
  notizen: WbNotiz[];
}

function mergePos(
  items: readonly WbKachelItem[],
  gespeichert?: Record<string, { x: number; y: number }>,
): Record<string, { x: number; y: number }> {
  return Object.fromEntries(items.map((it) => [it.id, gespeichert?.[it.id] ?? { x: it.x, y: it.y }]));
}

function kantenGeometrie(
  pa: { x: number; y: number },
  aBreite: number,
  aHoehe: number,
  pb: { x: number; y: number },
  bBreite: number,
  bHoehe: number,
): { d: string; labelX: number; labelY: number } {
  if (pb.y >= pa.y + aHoehe) {
    const ax = pa.x + aBreite / 2;
    const ay = pa.y + aHoehe;
    const bx = pb.x + bBreite / 2;
    const by = pb.y;
    const my = (ay + by) / 2;
    return { d: `M ${ax} ${ay} L ${ax} ${my} L ${bx} ${my} L ${bx} ${by}`, labelX: (ax + bx) / 2, labelY: my };
  }
  if (pa.y >= pb.y + bHoehe) {
    const ax = pa.x + aBreite / 2;
    const ay = pa.y;
    const bx = pb.x + bBreite / 2;
    const by = pb.y + bHoehe;
    const my = (ay + by) / 2;
    return { d: `M ${ax} ${ay} L ${ax} ${my} L ${bx} ${my} L ${bx} ${by}`, labelX: (ax + bx) / 2, labelY: my };
  }
  const ay = pa.y + Math.min(120, aHoehe / 2);
  const by = pb.y + Math.min(120, bHoehe / 2);
  let ax = pa.x + aBreite / 2;
  let bx = pb.x + bBreite / 2;
  if (pb.x >= pa.x + aBreite) {
    ax = pa.x + aBreite;
    bx = pb.x;
  } else if (pa.x >= pb.x + bBreite) {
    ax = pa.x;
    bx = pb.x + bBreite;
  }
  const mx = (ax + bx) / 2;
  return { d: `M ${ax} ${ay} L ${mx} ${ay} L ${mx} ${by} L ${bx} ${by}`, labelX: mx, labelY: (ay + by) / 2 };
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
  const kachelRefs = useRef<Map<string, HTMLElement>>(new Map());
  const hatGesteuertRef = useRef(false);
  const speicherKey = `${modus}:${brettId ?? "lokal"}`;
  const schreibeBrett = useCallback(
    (ereignis: BrettEreignis | null) => {
      if (!brettId || !ereignis) return;
      void api.anhaengen(brettId, ereignis).catch(() => {});
    },
    [api, brettId],
  );
  const [werkzeug, setWerkzeug] = useState<Werkzeug>("schieben");
  const [cam, setCam] = useState<{ x: number; y: number; zoom: number }>({ x: 32, y: 28, zoom: 0.65 });
  const [hoehen, setHoehen] = useState<Record<string, number>>({});
  const [pos, setPos] = useState<Record<string, { x: number; y: number }>>(() =>
    mergePos(items, strukturBus.wbStand(speicherKey)?.pos),
  );
  const [spuren, setSpuren] = useState<WbSpur[]>(() => strukturBus.wbStand(speicherKey)?.spuren ?? []);
  const [pfeile, setPfeile] = useState<WbPfeil[]>(() => strukturBus.wbStand(speicherKey)?.pfeile ?? []);
  const [notizen, setNotizen] = useState<WbNotiz[]>(() => strukturBus.wbStand(speicherKey)?.notizen ?? []);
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
      const keysGleich =
        items.length === Object.keys(alt).length &&
        items.every((it) => Object.prototype.hasOwnProperty.call(alt, it.id));
      if (keysGleich) return alt;
      return mergePos(items, alt);
    });
  }, [items]);

  // Persist user strokes, arrows, notes & tile positions across mode switches (e.g. "← Zurück in Lektion", #1693).
  const [standKey, setStandKey] = useState(speicherKey);
  useEffect(() => {
    if (standKey !== speicherKey) {
      const gespeichert = strukturBus.wbStand(speicherKey);
      setPos(mergePos(items, gespeichert?.pos));
      setSpuren(gespeichert?.spuren ?? []);
      setPfeile(gespeichert?.pfeile ?? []);
      setNotizen(gespeichert?.notizen ?? []);
      setVerlauf([]);
      setStandKey(speicherKey);
      return;
    }
    const hatInhalt =
      spuren.length > 0 ||
      pfeile.length > 0 ||
      notizen.length > 0 ||
      items.some((it) => {
        const p = pos[it.id];
        return p && (p.x !== it.x || p.y !== it.y);
      });
    strukturBus.setzeWbStand(speicherKey, hatInhalt ? { pos, spuren, pfeile, notizen } : null);
  }, [speicherKey, standKey, items, pos, spuren, pfeile, notizen]);

  const verlaufRef = useRef(verlauf);
  verlaufRef.current = verlauf;

  const merkeSnapshot = useCallback(() => {
    setVerlauf((v) => [...v.slice(-24), { pos: { ...pos }, spuren: [...spuren], pfeile: [...pfeile], notizen: [...notizen] }]);
  }, [pos, spuren, pfeile, notizen]);

  const rueckgaengig = useCallback(() => {
    const v = verlaufRef.current;
    if (v.length === 0) return;
    const letzter = v[v.length - 1];
    const rest = v.slice(0, -1);
    verlaufRef.current = rest;
    setVerlauf(rest);
    setPos(letzter.pos);
    setSpuren(letzter.spuren);
    setPfeile(letzter.pfeile);
    setNotizen(letzter.notizen);
  }, []);

  // Measure real DOM tile heights (world px) so auto-fit & edge routing handle tall solution columns (#1695).
  const messeHoehen = useCallback(() => {
    setHoehen((alt) => {
      let geaendert = false;
      const neu: Record<string, number> = {};
      for (const it of items) {
        const h = kachelRefs.current.get(it.id)?.offsetHeight ?? 0;
        if (h > 0) neu[it.id] = h;
        else if (alt[it.id]) neu[it.id] = alt[it.id];
        if (neu[it.id] !== alt[it.id]) geaendert = true;
      }
      if (!geaendert && Object.keys(alt).length === Object.keys(neu).length) return alt;
      return neu;
    });
  }, [items]);

  useLayoutEffect(() => {
    messeHoehen();
    if (typeof ResizeObserver === "undefined") return;
    const beob = new ResizeObserver(messeHoehen);
    if (flaecheRef.current) beob.observe(flaecheRef.current);
    for (const knoten of kachelRefs.current.values()) beob.observe(knoten);
    return () => beob.disconnect();
  }, [messeHoehen]);

  // Compute bounding box of all tiles using actual DOM heights and fit above the bottom hint bar (#1695).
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
      const domH = kachelRefs.current.get(it.id)?.offsetHeight ?? 0;
      const itH = domH > 0 ? domH : hoehen[it.id] ?? 420;
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + it.breite);
      maxY = Math.max(maxY, p.y + itH);
    }
    const hinweisEl = el.querySelector<HTMLElement>(".sf-wb-echt-hinweis");
    const hinweisH = hinweisEl && hinweisEl.offsetHeight > 0 ? hinweisEl.offsetHeight + 16 : 44;
    const obenRand = 20;
    const nutzB = Math.max(200, rect.width - 48);
    const nutzH = Math.max(120, rect.height - obenRand - hinweisH);
    const weltB = Math.max(300, maxX - minX);
    const weltH = Math.max(300, maxY - minY);
    const zoom = Math.max(0.2, Math.min(0.95, Math.min(nutzB / weltB, nutzH / weltH)));
    const x = (rect.width - (maxX - minX) * zoom) / 2 - minX * zoom;
    const y = obenRand + Math.max(0, (nutzH - (maxY - minY) * zoom) / 2) - minY * zoom;
    setCam({ x, y, zoom });
  }, [items, pos, hoehen]);

  // Fit on initial open and when settled tile heights update before the user pans/zooms manually.
  useEffect(() => {
    hatGesteuertRef.current = false;
  }, [modus]);

  useEffect(() => {
    if (hatGesteuertRef.current) return;
    const t = window.setTimeout(() => {
      if (!hatGesteuertRef.current) allesZeigen();
    }, 40);
    return () => window.clearTimeout(t);
  }, [allesZeigen, modus]);

  // Esc resets tool back to pointer (Brainfog standard)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (istAltGr(e)) return;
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
    hatGesteuertRef.current = true;
    const r = flaecheRef.current?.getBoundingClientRect();
    const cx = ankerX ?? (r ? r.width / 2 : 400);
    const cy = ankerY ?? (r ? r.height / 2 : 300);
    setCam((alt) => {
      const neuZoom = Math.max(0.2, Math.min(1.8, Number((alt.zoom * faktor).toFixed(3))));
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
      hatGesteuertRef.current = true;
      setCam((alt) => ({ ...alt, x: z.camX + (e.clientX - z.startX), y: z.camY + (e.clientY - z.startY) }));
      return;
    }
    if (z?.art === "kachel") {
      hatGesteuertRef.current = true;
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
  const kantenLayout = kanten
    .map((k) => {
      const a = kartenMap.get(k.von);
      const b = kartenMap.get(k.nach);
      if (!a || !b) return null;
      const pa = pos[a.id] ?? { x: a.x, y: a.y };
      const pb = pos[b.id] ?? { x: b.x, y: b.y };
      const geo = kantenGeometrie(pa, a.breite, hoehen[a.id] ?? 420, pb, b.breite, hoehen[b.id] ?? 420);
      return { k, ...geo };
    })
    .filter((e): e is NonNullable<typeof e> => e !== null);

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
            <button type="button" className="sf-mini" aria-label="Verkleinern" title="Verkleinern" onClick={() => zoomeUmFaktor(0.85)}>
              −
            </button>
            <button
              type="button"
              className="sf-zoom-wert"
              title="Auf 100 % setzen"
              onClick={() => {
                hatGesteuertRef.current = true;
                setCam((c) => ({ ...c, zoom: 1 }));
              }}
            >
              {zoomProzent} %
            </button>
            <button type="button" className="sf-mini" aria-label="Vergrößern" title="Vergrößern" onClick={() => zoomeUmFaktor(1.18)}>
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
            {kantenLayout.map(({ k, d }) => (
              <path
                key={k.id}
                className="sf-wb-welt-kante"
                d={d}
                markerEnd="url(#sf-wb-pfeilspitze)"
              />
            ))}
          </svg>

          {/* Echte vollformatige Kacheln auf der unendlichen Fläche */}
          {items.map((it) => {
            const p = pos[it.id] ?? { x: it.x, y: it.y };
            return (
              <article
                key={it.id}
                ref={(node) => {
                  if (node) kachelRefs.current.set(it.id, node);
                  else kachelRefs.current.delete(it.id);
                }}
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
                    <strong>
                      <Text text={it.titel} />
                    </strong>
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

          {/* Kantenlabels über den Kacheln in der offenen Lücke, damit kein Text abgeschnitten wird (#1695) */}
          {kantenLayout.map(({ k, labelX, labelY }) =>
            k.label ? (
              <span
                key={`lbl-${k.id}`}
                className="sf-wb-kante-label"
                data-testid={`wb-kante-label-${k.id}`}
                style={{ left: `${labelX}px`, top: `${labelY}px` }}
                aria-hidden="true"
              >
                {k.label}
              </span>
            ) : null,
          )}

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
