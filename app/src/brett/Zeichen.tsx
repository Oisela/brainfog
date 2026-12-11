import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from "react";
import type { BrettEreignis } from "./api";
import { gefaerbt, letzterBlock, stelleKiste } from "./block";
import { mitte, spitze, type Kiste } from "./geometrie";
import { farbe } from "./karten";
import { fuehrung, reglerZug, spieleRegler, type Ort } from "./fuehrung";
import { stillGewuenscht } from "../heute-himmel/bewegung";
import { abspiel } from "./lektion";
import { tempo } from "./tempo";
import { dreidStelle } from "./kacheln/dreid-orte";
import { graphPunkt } from "./kacheln/Graph";
import type { BlockSchritt } from "../../../typen/BlockSchritt";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { Stelle } from "../../../typen/Stelle";
import type { Zeiger } from "../../../typen/Zeiger";

const PUNKT_HALB = 12;
/** How long the signs take to fade out at their end, in ms at tempo 1. */
const AUS = 600;
/** How long the tutor's mouse glides to its place, in ms at tempo 1. */
const GLEITEN = 600;

function graphInnen(el: Extract<BrettLiegend, { art: "graph" }>, kachel: Element, punkt: readonly number[]): DOMRect | null {
  const ort = graphPunkt(el, punkt);
  if (!ort) return null;
  const svg = kachel.querySelector<SVGSVGElement>("svg.brett-graph-svg");
  const vb = svg?.getAttribute("viewBox")?.split(/[\s,]+/).map(Number);
  if (!svg || vb?.length !== 4 || !(vb[2] > 0 && vb[3] > 0)) return null;
  // From the box on screen, not `getScreenCTM`: WebKit leaves the surface's zoom out of that
  // (overall view 0.6, finding 3). The viewBox is fitted with "meet": one scale, centered.
  const r = svg.getBoundingClientRect();
  const k = Math.min(r.width / vb[2], r.height / vb[3]);
  const px = r.left + (r.width - vb[2] * k) / 2 + (ort.x - vb[0]) * k;
  const py = r.top + (r.height - vb[3] * k) / 2 + (ort.y - vb[1]) * k;
  return new DOMRect(px - PUNKT_HALB, py - PUNKT_HALB, PUNKT_HALB * 2, PUNKT_HALB * 2);
}

/**
 * An arrow as a bow beside the formulas, not straight through them (overall view 0.6, finding 3):
 * from the right of `a` to the bottom (or top) middle of `b`, as in the design. Start, two
 * control points, end.
 */
export function bogen(a: Kiste, b: Kiste): [number, number][] {
  const p: [number, number] = [a.x + a.b + 12, a.y + a.h / 2];
  const unter = b.y + b.h / 2 >= p[1];
  const q: [number, number] = [b.x + b.b / 2, unter ? b.y + b.h + 8 : b.y - 8];
  return [p, [p[0] + 60, p[1]], [q[0], q[1] + (unter ? 90 : -90)], q];
}

/**
 * The box of a place in world pixels, found in what its tile drew: a line by `data-zeile`, a term
 * by its mark as class (`t-<name>`). What is not drawn that way counts as the whole tile, unless
 * `genau`: then a place inside that is not there (yet) is none.
 */
function stelleIn(welt: Element | null | undefined, kisten: Map<string, Kiste>, elemente: BrettLiegend[], s: Stelle | undefined, genau: boolean): Kiste | null {
  const kiste = s && kisten.get(s.kachel);
  if (!kiste) return null;
  const kachel = [...(welt?.children ?? [])].find((n) => (n as HTMLElement).dataset?.id === s.kachel);
  if (!kachel) return genau ? null : kiste;
  const el = elemente.find((e) => e.id === s.kachel);
  const innenBox =
    el?.art === "graph" && s.punkt
      ? graphInnen(el, kachel, s.punkt)
      : el?.art === "dreid" && s.punkt
        ? dreidStelle(el.id, s.punkt)
        : null;
  const punkt = el?.art === "graph" || el?.art === "dreid" ? undefined : s.punkt;
  // T6n: the solution sheet names its lines by ID; the pointer counts them top to bottom, as the core does.
  const reihe = s.zeile === undefined ? null : (kachel.querySelector(`[data-zeile="${s.zeile}"]`) ?? kachel.querySelectorAll(".lb-zeile")[s.zeile] ?? null);
  const innen = innenBox ? null : (s.marke && (reihe ?? kachel).getElementsByClassName(s.marke)[0]) || reihe;
  if (genau && (s.zeile !== undefined || s.marke) && !innen) return null;
  return stelleKiste(kiste, kachel.getBoundingClientRect(), innenBox ?? innen?.getBoundingClientRect() ?? null, punkt);
}

/** The boxes of the signs' places (start and, for an arrow, end), measured once they stand. */
function useOrte(svg: RefObject<SVGSVGElement | null>, zeiger: Zeiger[], kisten: Map<string, Kiste>, elemente: BrettLiegend[], da: boolean, genau = false) {
  const [orte, setOrte] = useState<[Kiste | null, Kiste | null][]>([]);
  useLayoutEffect(() => {
    if (!da) return;
    // The tiles lie in the world; the signs in the layer above them (0.7, G3), so not among their siblings.
    const welt = svg.current?.closest(".brett-welt") ?? svg.current?.parentElement;
    setOrte(zeiger.map((z) => [stelleIn(welt, kisten, elemente, z.stelle, genau), stelleIn(welt, kisten, elemente, z.nach, genau)]));
  }, [zeiger, kisten, elemente, da]);
  return orte;
}

/** An ellipse around a term: center and radii, in world pixels. */
export type Oval = { cx: number; cy: number; rx: number; ry: number };

/**
 * Ellipses close around the terms (design entwuerfe/v0.6/formeln), narrowed where two would cover
 * each other (UZ1: two terms side by side in one step overlapped). Along the axis the terms lie
 * apart on, both shrink by the same share until 2 px stay between them; terms that cover each other
 * themselves keep their ellipses.
 */
export function ovale(kisten: readonly Kiste[]): Oval[] {
  const o = kisten.map((a) => {
    const [cx, cy] = mitte(a);
    return { cx, cy, rx: a.b / 2 + 12, ry: a.h / 2 + 8 };
  });
  for (let i = 0; i < o.length; i++)
    for (let j = i + 1; j < o.length; j++) {
      const [a, b, ka, kb] = [o[i], o[j], kisten[i], kisten[j]];
      const dx = Math.abs(a.cx - b.cx) - 2;
      const dy = Math.abs(a.cy - b.cy) - 2;
      if (a.rx + b.rx <= dx || a.ry + b.ry <= dy) continue;
      if (dx >= (ka.b + kb.b) / 2 - 2) {
        const f = dx / (a.rx + b.rx);
        a.rx *= f;
        b.rx *= f;
      } else if (dy >= (ka.h + kb.h) / 2 - 2) {
        const f = dy / (a.ry + b.ry);
        a.ry *= f;
        b.ry *= f;
      }
    }
  return o;
}

/** A stroke through a place, slanted as in the design (erklaeren, "kürzen"). */
const streich = (i: number, a: Kiste, stil: CSSProperties) => (
  <line key={i} className="streich" pathLength={1} style={stil} x1={a.x - 4} y1={a.y + a.h * 0.62} x2={a.x + a.b + 4} y2={a.y + a.h * 0.38} />
);

/** Where the tutor's mouse pointed last, in world pixels: the next sign's mouse glides from there (F15). */
let maus: [number, number] | null = null;

/**
 * The fleeting signs of one block step (docs/format/whiteboard.md, "Stelle und Zeiger"): a circle
 * around a place, an arrow from one to another, a place in color, a stroke through it. Drawn over
 * the tiles in world pixels and never laid on the board; circles, arrows and strokes grow as they
 * are drawn. They come after `ab` ms (once the line they point into stands) and fade out at the end
 * of `dauer` ms from then; whoever shows them takes them away. A stroke does not fade: `dauer` is a
 * guess and the step may last longer (pause, voice), so it stands until `Gestrichen` draws it on
 * once its step is played.
 *
 * The tutor's mouse is not among them: it stays through all steps (`Maus`).
 */
export function Zeichen({ zeiger, kisten, elemente, dauer, ab = 0 }: { zeiger: Zeiger[]; kisten: Map<string, Kiste>; elemente: BrettLiegend[]; dauer: number; ab?: number }) {
  const svg = useRef<SVGSVGElement>(null);
  const [da, setDa] = useState(ab <= 0);
  useEffect(() => {
    if (da) return;
    const t = setTimeout(() => setDa(true), ab);
    return () => clearTimeout(t);
  }, []);
  const orte = useOrte(svg, zeiger, kisten, elemente, da);
  // E3: a term shown lights up the slider of the same name in every graph; E4: a slider is moved.
  const [gekoppelt, setGekoppelt] = useState<{ k: Kiste; farbe?: string }[]>([]);
  useLayoutEffect(() => {
    const welt = svg.current?.closest(".brett-welt") ?? svg.current?.parentElement;
    if (!da || !welt) return;
    // In the colour of its term: the same thing, the same colour (rule 6).
    const namen = new Map(zeiger.flatMap((z) => (z.art === "zeigen" && z.stelle.marke ? [[z.stelle.marke.slice(2), farbe(z.farbe)] as const] : [])));
    setGekoppelt(
      [...welt.querySelectorAll<HTMLInputElement>(".brett-graph-regler input")]
        .filter((i) => namen.has(i.getAttribute("aria-label") ?? ""))
        .flatMap((i) => {
          const kachel = (i.closest("[data-id]") as HTMLElement | null)?.dataset.id;
          const k = kachel && ortKiste(welt, kisten, { kachel, el: i.closest("label") ?? i });
          return k ? [{ k, farbe: namen.get(i.getAttribute("aria-label")!) }] : [];
        }),
    );
  }, [zeiger, kisten, da]);
  useEffect(() => {
    const welt = svg.current?.closest(".brett-welt") ?? svg.current?.parentElement;
    const z = zeiger.find((x) => x.art === "regler");
    if (!da || !welt || !z?.regler || z.wert === undefined) return;
    // E8: with "Weniger Bewegung" the slider just stands at its new value, no pointer moves.
    if (stillGewuenscht()) return void reglerZug.setze({ kachel: z.stelle.kachel, regler: z.regler, wert: z.wert, ms: 0 });
    return spieleRegler(welt, z.stelle.kachel, z.regler, z.wert, tempo.wert());
  }, [da]);
  // The circles around terms of this step, laid out together so none covers another (UZ1).
  const umTerm = (z: Zeiger) => z.art === "kreis" && (z.stelle.zeile !== undefined || !!z.stelle.marke || !!z.stelle.punkt);
  const kreise = zeiger.flatMap((z, i) => (umTerm(z) && orte[i]?.[0] ? [i] : []));
  const oval = new Map(ovale(kreise.map((i) => orte[i][0]!)).map((o, k) => [kreise[k], o]));

  // A placeholder while it waits: the signs before it step back already (rule 3), while the line is typed.
  if (!da) return <svg className="brett-zeichen-bald" aria-hidden="true" />;
  return (
    <>
      <svg ref={svg} className="brett-zeichen" aria-hidden="true" style={{ animationDelay: `0ms, ${Math.max(0, dauer - AUS / tempo.wert())}ms` }}>
        {zeiger.map((z, i) => {
          const [a, b] = orte[i] ?? [null, null];
          if (!a) return null;
          const stil = { color: farbe(z.farbe) };
          if (z.art === "streichen" || z.art === "regler") return null;
          if (z.art === "farbe" || z.art === "zeigen") return <rect key={i} className="gefuellt" style={stil} x={a.x - 2} y={a.y - 2} width={a.b + 4} height={a.h + 4} rx={4} />;
          if (z.art === "kreis") {
            // Without a place inside, the whole tile: a frame, not an ellipse far around it.
            const s = z.stelle;
            if (s.zeile === undefined && !s.marke && !s.punkt) return <rect key={i} className="rahmen" pathLength={1} style={stil} x={a.x - 6} y={a.y - 6} width={a.b + 12} height={a.h + 12} rx={8} />;
            const o = oval.get(i)!;
            return <ellipse key={i} pathLength={1} style={stil} cx={o.cx} cy={o.cy} rx={o.rx} ry={o.ry} />;
          }
          if (!b) return null;
          const [p, c1, c2, q] = bogen(a, b);
          return (
            <g key={i} style={stil}>
              <path d={`M${p} C${c1} ${c2} ${q}`} pathLength={1} />
              <polygon className="gefuellt" points={spitze(c2, q)} />
            </g>
          );
        })}
        {gekoppelt.map(({ k, farbe: c }, i) => <rect key={`g${i}`} className="gefuellt" style={{ color: c }} x={k.x - 2} y={k.y - 2} width={k.b + 4} height={k.h + 4} rx={4} />)}
      </svg>
      <svg className="brett-gestrichen brett-streicht" aria-hidden="true">
        {zeiger.map((z, i) => {
          const a = orte[i]?.[0];
          return z.art === "streichen" && a ? streich(i, a, { color: farbe(z.farbe) }) : null;
        })}
      </svg>
    </>
  );
}

/** The box of an element an engine names, in world pixels, measured in its tile. */
function ortKiste(welt: Element | null | undefined, kisten: Map<string, Kiste>, o: Ort): Kiste | null {
  const kiste = kisten.get(o.kachel);
  const kachel = [...(welt?.children ?? [])].find((n) => (n as HTMLElement).dataset?.id === o.kachel);
  if (!kiste || !kachel || !o.el.isConnected) return null;
  const r = o.el.getBoundingClientRect();
  const innen = o.anteil ? new DOMRect(r.left + r.width * o.anteil[0], r.top + r.height * o.anteil[1], 0, 0) : r;
  return stelleKiste(kiste, kachel.getBoundingClientRect(), innen);
}

/** Where the tip goes on a place: at its lower part, as in the design (erklaeren, `point`). */
const spitzeAuf = (k: Kiste): [number, number] => (k.b === 0 && k.h === 0 ? [k.x, k.y] : [k.x + Math.min(k.b * 0.4, 60), k.y + k.h - 6]);

/**
 * The tutor's mouse (0.7, A2; UZ1; 0.8.34, E1): the one drawn pointer of the board. It points at
 * `stelle` only when a step points somewhere (`ruht` false); otherwise it rests out of the way,
 * below right of the tile the step talks about, for the text cursor explains a line (Alessio,
 * 11. 12.). An engine takes the lead for a moment (`fuehrung`): then it glides where the engine
 * says, carries what it drags and lights up places, and back once the engine lets go. It always
 * glides from where it was, never jumps. It comes `ab` ms after the place changed: while he
 * writes a line it is the text cursor of that line (`formel/Rechenzeile.tsx`), so the arrow waits
 * where it was. A place that is not drawn (yet) keeps it where it pointed last; it never goes away
 * while the block plays.
 */
export function Maus({ stelle, kisten, elemente, ab = 0, ruht = false }: { stelle: Stelle | null; kisten: Map<string, Kiste>; elemente: BrettLiegend[]; ab?: number; ruht?: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const zeigt = useRef<SVGGElement>(null);
  const schluessel = JSON.stringify([stelle, ruht]);
  const [jetzt, setJetzt] = useState<{ stelle: Stelle; ruht: boolean } | null>(() => (ab > 0 || !stelle ? null : { stelle, ruht }));
  useEffect(() => {
    const neu = stelle ? { stelle, ruht } : null;
    if (ab <= 0) return setJetzt(neu);
    const t = setTimeout(() => setJetzt(neu), ab);
    return () => clearTimeout(t);
  }, [schluessel]);
  const zeiger = useMemo<Zeiger[]>(() => (jetzt && !jetzt.ruht ? [{ art: "kreis", stelle: jetzt.stelle }] : []), [JSON.stringify(jetzt)]);
  const ziel = useOrte(svg, zeiger, kisten, elemente, true)[0]?.[0];
  // E5: a tafel or applet plays its steps with its own mouse (erklaer.js); the board's hands over
  // there, out of the way and faded, so there is always one pointer to follow.
  const drin = !!jetzt && !jetzt.ruht && ["tafel", "applet"].includes(elemente.find((e) => e.id === jetzt.stelle.kachel)?.art ?? "");
  const ruheKiste = jetzt?.ruht || drin ? kisten.get(jetzt!.stelle.kachel) : undefined;
  const f = useSyncExternalStore(fuehrung.abonniere, fuehrung.wert);
  const [gefuehrt, setGefuehrt] = useState<{ nach: Kiste; leuchten: Kiste[] } | null>(null);
  useLayoutEffect(() => {
    const welt = svg.current?.closest(".brett-welt") ?? svg.current?.parentElement;
    const nach = f && ortKiste(welt, kisten, f.nach);
    setGefuehrt(nach ? { nach, leuchten: (f!.leuchten ?? []).flatMap((o) => ortKiste(welt, kisten, o) ?? []) } : null);
  }, [f, kisten]);
  // E5: where the board's pointer was when it handed over, told to the tile so its mouse goes on from there.
  const drinId = drin ? jetzt!.stelle.kachel : null;
  const uebergeben = useRef<string | null>(null);
  useLayoutEffect(() => {
    // Before the pointer moves on: `maus` is still where it was.
    const k = drinId ? kisten.get(drinId) : undefined;
    if (drinId === uebergeben.current) return;
    uebergeben.current = drinId;
    if (!drinId || !k || !maus || !(k.b > 0 && k.h > 0)) return;
    abspiel.mausAn(drinId, [Math.min(1, Math.max(0, (maus[0] - k.x) / k.b)), Math.min(1, Math.max(0, (maus[1] - k.y) / k.h))]);
  }, [drinId]);
  const [steht, setSteht] = useState(maus);
  useLayoutEffect(() => {
    const g = zeigt.current;
    if (!g) return;
    const nach: [number, number] | null = gefuehrt
      ? spitzeAuf(gefuehrt.nach)
      : ruheKiste
        ? [ruheKiste.x + ruheKiste.b + 14, ruheKiste.y + ruheKiste.h + 10]
        : ziel && !drin
          ? spitzeAuf(ziel)
          : maus;
    if (!nach) return;
    const von = maus ?? nach;
    maus = nach;
    // E8: with "Weniger Bewegung" it stands where it goes, no gliding.
    const ms = stillGewuenscht() ? 0 : (gefuehrt && f ? f.ms : GLEITEN) / tempo.wert();
    g.style.transition = "none";
    g.style.transform = `translate(${von[0]}px, ${von[1]}px)`;
    g.getBoundingClientRect(); // the start has to be laid out before it glides
    g.style.transition = `transform ${ms}ms ease-in-out, opacity ${300 / tempo.wert()}ms`;
    g.style.transform = `translate(${nach[0]}px, ${nach[1]}px)`;
    if (!steht) setSteht(nach);
  }, [ziel?.x, ziel?.y, ziel?.b, ziel?.h, ruheKiste?.x, ruheKiste?.y, ruheKiste?.b, ruheKiste?.h, gefuehrt, !!steht]);
  return (
    <svg ref={svg} className="brett-mausbahn" aria-hidden="true">
      {gefuehrt?.leuchten.map((k, i) => <rect key={i} className="brett-leuchtet" x={k.x - 3} y={k.y - 3} width={k.b + 6} height={k.h + 6} rx={5} />)}
      {(ziel || ruheKiste || gefuehrt || steht) && (
        <g ref={zeigt} className={drin && !gefuehrt ? "brett-maus drin" : "brett-maus"}>
          {f?.traegt && (
            <foreignObject className="brett-traegt" x={-14} y={-34} width={240} height={60}>
              <div dangerouslySetInnerHTML={{ __html: f.traegt }} />
            </foreignObject>
          )}
          {/* The arrow of the design (erklaeren, `#ptr`), its tip at the origin. */}
          <polygon points="0,0 0,16 4.5,12.5 7.5,19 10,18 7,11.5 12.5,11.5" />
        </g>
      )}
    </svg>
  );
}

/**
 * What a board's blocks struck through (`streichen`) stays struck while its tile lies
 * (docs/format/whiteboard.md): from every block in the log, but of a block that plays only the
 * steps it played (`gespielt`, from BrettAbspielen; the playing step draws its own stroke), and of
 * the last block nothing before it begins. Computed, never stored.
 */
export function striche(verlauf: BrettEreignis[], gespielt: ReadonlyMap<string, { n: number; ruht: boolean }>): Zeiger[] {
  const letzter = letzterBlock(verlauf);
  return verlauf.flatMap((e) => {
    if (e.art !== "wb_block") return [];
    const g = gespielt.get(String(e.block));
    const bis = g ? (g.ruht ? undefined : g.n - 1) : letzter && !letzter.bestaetigt && letzter.block.id === e.block ? 0 : undefined;
    // Written only after the core checked it, so its form holds.
    return gefaerbt(e.erklaerart, e.schritte as BlockSchritt[]).slice(0, bis).flatMap((s) => (s.zeiger ?? []).filter((z) => z.art === "streichen"));
  });
}

/** The strokes that stay, over the tiles; only where the struck place lies, never over a whole tile. */
export function Gestrichen({ zeiger, kisten, elemente }: { zeiger: Zeiger[]; kisten: Map<string, Kiste>; elemente: BrettLiegend[] }) {
  const svg = useRef<SVGSVGElement>(null);
  const orte = useOrte(svg, zeiger, kisten, elemente, true, true);
  return (
    <svg ref={svg} className="brett-gestrichen" aria-hidden="true">
      {zeiger.map((z, i) => {
        const a = orte[i]?.[0];
        return a ? streich(i, a, { color: farbe(z.farbe) }) : null;
      })}
    </svg>
  );
}
