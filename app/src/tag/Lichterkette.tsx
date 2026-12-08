import { useEffect, useState } from "react";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import "./lichterkette.css";

/** Dev proposal: the kind of a point by its words, as the sign the app uses for it everywhere. */
const zeichen = (titel: string): SymbolName | null => (/übung|blatt|aufgabe/i.test(titel) ? "aufgaben" : /vorlesung|lektion|kapitel|skript/i.test(titel) ? "buch" : /karte|wiederhol/i.test(titel) ? "kopieren" : null);
/** „3.1“ out of „Übungsblatt 3.1 rechnen“: the short word under a point. */
const nummer = (titel: string): string => titel.match(/\d+(\.\d+)?/)?.[0] ?? "";

/** One point of the week: something to get done, or a fixed date (a star). */
export interface Licht {
  id: string;
  titel: string;
  /** The subject's colour: it shows only once the point is done. */
  farbe?: string;
  fach?: string;
  fertig: boolean;
  /** Share of the week's effort, 0 to 1: the bigger, the bigger the point. */
  gewicht: number;
  /** A fixed date (exam, deadline): a star with its day, e.g. "Fr 12.". */
  fest?: string;
  /** Where he stands with it, in words: "noch offen", "mit Hilfe geschafft". */
  stand?: string;
  /** A short word under the point, e.g. "KW 50". */
  marke?: string;
  /** Picked for today. */
  heute?: boolean;
}

/** What a point is about, read when its card opens: what to do, and why it stands in the week. */
export interface LichtInfo {
  was: string;
  warum?: string;
}

const JE_REIHE = 5;
const B = 720;
const REIHE = 120;
const RAND = 90;
const OBEN = 40;
/** Proposal: the room one point takes along the line, in pixels. */
const SCHRITT = 84;

/** Radius of a point: the smallest stays clickable, the biggest does not crowd its neighbours. */
export const radius = (gewicht: number, anzahl: number): number => Math.max(12, Math.min(26, 12 + 14 * Math.sqrt(Math.min(1, gewicht * Math.max(1, anzahl)) / 3)));

const stern = (cx: number, cy: number, r: number): string =>
  Array.from({ length: 10 }, (_, i) => {
    const w = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    return `${cx + rr * Math.cos(w)},${cy + rr * Math.sin(w)}`;
  }).join(" ");

/** Where point `i` sits: rows run left to right, then right to left, like a snake. */
export function ort(i: number, je = JE_REIHE): { x: number; y: number } {
  const reihe = Math.floor(i / je);
  const k = i % je;
  const spalte = reihe % 2 ? je - 1 - k : k;
  return { x: RAND + (spalte * (B - 2 * RAND)) / Math.max(1, je - 1), y: OBEN + reihe * REIHE };
}

const ortBei = ort;
/** The piece of line that ends at point `i` (i > 0): straight along a row, a half circle down to the next. */
function stueck(i: number, je = JE_REIHE): string {
  const { x, y } = ort(i, je);
  return i % je === 0 ? ` A ${REIHE / 2} ${REIHE / 2} 0 0 ${Math.floor(i / je) % 2 ? 1 : 0} ${x} ${y}` : ` L ${x} ${y}`;
}

const stueckBei = stueck;
/** The line through all points. */
function linie(n: number, je = JE_REIHE): string {
  let d = `M ${ort(0, je).x} ${ort(0, je).y}`;
  for (let i = 1; i < n; i++) d += stueck(i, je);
  return d;
}

/**
 * The week as one winding line of points (7. 12.): everything to get done this week, with no days.
 * All grey at first; what is done takes its subject's colour, so colour is the reward. Size says
 * effort. A fixed date is a star with its day in a dashed red ring. A click on a point shows what
 * it is, and there he ticks it off himself.
 */
export function Lichterkette({
  lichter: roh,
  onOeffne,
  onAbhaken,
  hier,
  info,
  oeffnen = "Zur Aufgabe",
  probe = false,
}: {
  /**
   * Dev proposal (8. 12.): one straight row, smaller, every point to tick (and un-tick) in a list
   * below. Ticking is played here, nothing is written: un-ticking does not exist in the core yet.
   */
  probe?: boolean;
  lichter: readonly Licht[];
  onOeffne: (id: string) => void;
  /** Left out where a point cannot be ticked by hand (a whole week). */
  onAbhaken?: (id: string) => void;
  /** The word on the button that opens a point. */
  oeffnen?: string;
  /** The point he was at last: it is marked, so he sees where to go on. */
  hier?: string | null;
  /** Reads what a point is about, for its card. */
  info?: (id: string) => Promise<LichtInfo | null>;
}) {
  const [offen, setOffen] = useState<string | null>(() => hier ?? null);
  const [gelesen, setGelesen] = useState<{ id: string; info: LichtInfo } | null>(null);
  useEffect(() => {
    if (!offen || !info || offen.startsWith("fest:")) return;
    let weg = false;
    info(offen).then(
      (i) => !weg && i && setGelesen({ id: offen, info: i }),
      () => {},
    );
    return () => {
      weg = true;
    };
  }, [offen, info]);
  const [legende, setLegende] = useState(false);
  useEffect(() => {
    if (!legende) return;
    const zu = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "pointerdown" && (e.target as Element | null)?.closest?.(".lk-info")) return;
      setLegende(false);
    };
    document.addEventListener("pointerdown", zu, true);
    document.addEventListener("keydown", zu, true);
    return () => {
      document.removeEventListener("pointerdown", zu, true);
      document.removeEventListener("keydown", zu, true);
    };
  }, [legende]);
  const [gespielt, setGespielt] = useState<Record<string, boolean>>({});
  // Proposal: one connected line. All in one row while the width holds them; narrower, it winds.
  const [rahmen, setRahmen] = useState<HTMLElement | null>(null);
  const [breit, setBreit] = useState(1200);
  useEffect(() => {
    if (!rahmen || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setBreit(rahmen.clientWidth || 1200));
    ro.observe(rahmen);
    return () => ro.disconnect();
  }, [rahmen]);
  if (roh.length === 0) return null;
  const lichter = probe ? roh.map((l) => (l.id in gespielt ? { ...l, fertig: gespielt[l.id] } : l)) : roh;
  // Proposal: straight rows, each from left to right; a long line (the year) breaks into rows without the bend.
  const je = probe ? Math.max(2, Math.min(lichter.length, Math.floor((breit - 2 * RAND) / SCHRITT) + 1)) : JE_REIHE;
  // One unit is one pixel in the proposal, so the points keep their size whatever the width.
  const weite = probe ? 2 * RAND + (je - 1) * SCHRITT : B;
  const ort = (i: number) => {
    if (!probe) return ortBei(i, je);
    const reihe = Math.floor(i / je);
    return { x: RAND + (reihe % 2 ? je - 1 - (i % je) : i % je) * SCHRITT, y: OBEN + reihe * REIHE };
  };
  const stueck = (i: number) =>
    !probe ? stueckBei(i, je) : i % je === 0 ? ` A ${REIHE / 2} ${REIHE / 2} 0 0 ${Math.floor(i / je) % 2 ? 1 : 0} ${ort(i).x} ${ort(i).y}` : ` L ${ort(i).x} ${ort(i).y}`;
  const reihen = Math.ceil(lichter.length / je);
  const hoehe = OBEN + (reihen - 1) * REIHE + 60;
  const an = lichter.filter((l) => l.fertig && !l.fest).length;
  const zuTun = lichter.filter((l) => !l.fest).length;
  const gewaehlt = lichter.findIndex((l) => l.id === offen);
  const g = gewaehlt >= 0 ? lichter[gewaehlt] : null;
  const go = g ? ort(gewaehlt) : null;
  return (
    <figure ref={setRahmen} className="lichterkette" data-probe={probe || undefined} data-alle={zuTun > 0 && an === zuTun ? "" : undefined} aria-label={`Deine Woche: ${an} von ${zuTun} geschafft`}>
      <button type="button" className="lk-info" aria-label="Was die Zeichen bedeuten" aria-expanded={legende} onClick={() => setLegende(!legende)}>
        i
      </button>
      {legende && (
        <ul className="lk-legende klein" role="note">
          <li>
            <i /> offen
          </li>
          <li>
            <i className="lk-l-an" /> geschafft
          </li>
          <li>
            <i className="lk-l-gross" /> groß = viel Aufwand
          </li>
          <li>
            <i className="lk-l-stern">★</i> fixer Termin
          </li>
        </ul>
      )}
      {/* As big as the page lets it (7. 12.): the full width, or as wide as the window's height allows. */}
      <div className="lk-flaeche" style={{ width: probe ? `min(100%, ${weite}px)` : `min(100%, calc((100vh - 240px) * ${B / hoehe}))` }}>
      <svg viewBox={`0 0 ${weite} ${hoehe}`} role="list">
        <path className="lk-kabel" d={probe ? lichter.map((_, i) => (i ? stueck(i) : `M ${ort(0).x} ${ort(0).y}`)).join("") : linie(lichter.length, je)} />
        {/* Between two done points the line takes both colours, mixed in the middle (7. 12.). */}
        {lichter.map((l, i) => {
          const v = lichter[i - 1];
          if (!v?.fertig || !l.fertig) return null;
          const a = ort(i - 1);
          const b = ort(i);
          return (
            <g key={`s${l.id}`}>
              <linearGradient id={`lk-g-${i}`} gradientUnits="userSpaceOnUse" x1={a.x} y1={a.y} x2={b.x} y2={b.y || a.y + 0.01}>
                <stop offset="0" style={{ stopColor: v.farbe ?? "var(--ok)" }} />
                <stop offset="1" style={{ stopColor: l.farbe ?? "var(--ok)" }} />
              </linearGradient>
              <path className="lk-stueck" pathLength={2} stroke={`url(#lk-g-${i})`} d={`M ${a.x} ${a.y}${stueck(i)}`} />
            </g>
          );
        })}
        {lichter.map((l, i) => {
          const { x, y } = ort(i);
          const r = l.fest ? 18 : radius(l.gewicht, zuTun);
          const name = `${l.fach ? `${l.fach}: ` : ""}${l.titel}${l.fest ? `, fix am ${l.fest}` : l.fertig ? ", geschafft" : ""}`;
          return (
            <g
              key={l.id}
              role="listitem"
              className="lk-licht"
              data-an={l.fertig ? "" : undefined}
              data-fest={l.fest ? "" : undefined}
              data-offen={l.id === offen ? "" : undefined}
              data-hier={l.id === hier && !l.fertig ? "" : undefined}
              style={l.farbe ? { color: l.farbe } : undefined}
              tabIndex={0}
              aria-label={name}
              onClick={() => setOffen(l.id === offen ? null : l.id)}
              onKeyDown={(e) => e.key === "Enter" && setOffen(l.id === offen ? null : l.id)}
            >
              {probe && l.fertig && (
                // Sparks around a point just ticked (dev proposal): they fly out once and are gone.
                <g className="lk-funken" style={{ transformOrigin: `${x}px ${y}px` }}>
                  {Array.from({ length: 10 }, (_, k) => {
                    const w = (Math.PI / 5) * k;
                    return <line key={k} x1={x + (r + 5) * Math.cos(w)} y1={y + (r + 5) * Math.sin(w)} x2={x + (r + 13) * Math.cos(w)} y2={y + (r + 13) * Math.sin(w)} />;
                  })}
                </g>
              )}
              {l.fest ? (
                <>
                  <polygon className="lk-birne" points={stern(x, y, r)} />
                  <text className="lk-datum" x={x} y={y + r + 16} textAnchor="middle">
                    {l.fest}
                  </text>
                </>
              ) : (
                <>
                  {l.id === hier && !l.fertig && (
                    <>
                      <circle className="lk-hier" cx={x} cy={y} r={r + 7} />
                      <text className="lk-hier-wort" x={x} y={y - r - 14} textAnchor="middle">
                        hier weiter
                      </text>
                    </>
                  )}
                  <circle className="lk-birne" cx={x} cy={y} r={r} />
                  {l.fertig ? (
                    <polyline className="lk-haken" points={`${x - r * 0.4},${y} ${x - r * 0.1},${y + r * 0.3} ${x + r * 0.42},${y - r * 0.3}`} />
                  ) : probe && zeichen(l.titel) ? (
                    <svg className="lk-zeichen" x={x - r * 0.55} y={y - r * 0.55} width={r * 1.1} height={r * 1.1} viewBox="0 0 18 18">
                      <SymbolBild name={zeichen(l.titel)!} />
                    </svg>
                  ) : (
                    <circle className="lk-kern" cx={x} cy={y} r={r * 0.3} />
                  )}
                  {probe && !l.marke && (
                    <text className="lk-datum lk-marke" x={x} y={y + r + 18} textAnchor="middle">
                      {[l.fach, nummer(l.titel)].filter(Boolean).join(" · ")}
                    </text>
                  )}
                  {l.marke && (
                    <text className="lk-datum lk-marke" x={x} y={y + r + 18} textAnchor="middle">
                      {l.marke}
                      {/* Proposal: a week says how far it is, right under its name. */}
                      {probe && l.stand && (
                        <tspan x={x} dy="1.25em" className="lk-marke-stand">
                          {l.stand.replace(" von ", "/").replace(" geschafft", "")}
                        </tspan>
                      )}
                    </text>
                  )}
                </>
              )}
            </g>
          );
        })}
      </svg>
      {g && go && (
        <div
          className="lk-karte"
          role="dialog"
          aria-label={g.titel}
          key={g.id}
          // Proposal: right below its point and tied to it, laid over what is underneath.
          style={probe ? { borderColor: g.farbe, left: `clamp(150px, ${(go.x / weite) * 100}%, calc(100% - 150px))`, top: `${((go.y + 44) / hoehe) * 100}%` } : { borderColor: g.farbe }}
        >
          <div className="lk-karte-kopf">
            {g.fach && (
              <b className="klein" style={{ color: g.farbe }}>
                {g.fach}
              </b>
            )}
            {g.heute && !g.fertig && <span className="home-heute-marke klein">heute</span>}
            {g.stand && <span className="klein gedaempft lk-karte-stand">{g.stand}</span>}
          </div>
          <p className="lk-karte-titel">{g.titel}</p>
          {gelesen?.id === g.id && (
            <dl className="lk-karte-info klein">
              <dt>Was zu tun ist</dt>
              <dd>{gelesen.info.was}</dd>
              {gelesen.info.warum && (
                <>
                  <dt>Warum diese Woche</dt>
                  <dd>{gelesen.info.warum}</dd>
                </>
              )}
            </dl>
          )}
          {g.fest && !probe ? (
            <p className="klein lk-karte-fest">Fixer Termin: {g.fest}</p>
          ) : (
            <div className="lk-karte-knoepfe">
              {probe && onAbhaken ? (
                // Played: the tick goes on and off, so he sees the point light up and go dark again.
                <button type="button" className="primaer" onClick={() => setGespielt({ ...gespielt, [g.id]: !g.fertig })}>
                  {g.fertig ? "Doch nicht" : "Abhaken"}
                </button>
              ) : g.fertig ? (
                <span className="klein gedaempft">Geschafft</span>
              ) : !onAbhaken ? null : (
                <button
                  type="button"
                  className="primaer"
                  onClick={() => {
                    onAbhaken(g.id);
                    setOffen(null);
                  }}
                >
                  Abhaken
                </button>
              )}
              <button type="button" onClick={() => onOeffne(g.id)}>
                {oeffnen} →
              </button>
            </div>
          )}
        </div>
      )}
      </div>
      {!probe && (
        <figcaption className="klein gedaempft">
          {an} von {zuTun} geschafft
        </figcaption>
      )}
    </figure>
  );
}
