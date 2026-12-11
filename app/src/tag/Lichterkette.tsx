import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import "./lichterkette.css";

/** The kind of a point by its words, as the sign the app uses for it everywhere. */
const zeichen = (titel: string): SymbolName | null => (/übung|blatt|aufgabe/i.test(titel) ? "aufgaben" : /vorlesung|lektion|kapitel|skript/i.test(titel) ? "buch" : /karte|wiederhol/i.test(titel) ? "kopieren" : null);
/** „3.1“ out of „Übungsblatt 3.1 rechnen“ and „1.3“ out of „QM Blatt 1, 1.3“: the short word under a point. */
export function nummer(titel: string): string {
  const ohneKlammer = titel.replace(/\([^)]*\)/g, "");
  const treffer = ohneKlammer.match(/\d+(?:\.\d+)*[a-z]?(?![a-zA-Z0-9])/g) ?? titel.match(/\d+(?:\.\d+)*[a-z]?(?![a-zA-Z0-9])/g);
  return treffer?.at(-1) ?? "";
}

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
const REIHE = 120;
const RAND = 90;
const OBEN = 40;
/** The room one point takes along the line, in pixels. */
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
  return { x: RAND + spalte * SCHRITT, y: OBEN + reihe * REIHE };
}

/** The piece of line that ends at point `i` (i > 0): straight along a row, a half circle down to the next. */
function stueck(i: number, je = JE_REIHE): string {
  const { x, y } = ort(i, je);
  return i % je === 0 ? ` A ${REIHE / 2} ${REIHE / 2} 0 0 ${Math.floor(i / je) % 2 ? 1 : 0} ${x} ${y}` : ` L ${x} ${y}`;
}

/** The line through all points. */
function linie(n: number, je = JE_REIHE): string {
  let d = `M ${ort(0, je).x} ${ort(0, je).y}`;
  for (let i = 1; i < n; i++) d += stueck(i, je);
  return d;
}

/** Horizontal offset (px) so `.lk-karte` centered at `punktX` stays within `[minLinks, maxRechts]`. */
export function klemmeKarte(punktX: number, karteBreite: number, minLinks: number, maxRechts: number): number {
  if (karteBreite <= 0 || maxRechts <= minLinks) return 0;
  const links = punktX - karteBreite / 2;
  const rechts = punktX + karteBreite / 2;
  if (maxRechts - minLinks < karteBreite) return minLinks - links;
  if (links < minLinks) return minLinks - links;
  if (rechts > maxRechts) return maxRechts - rechts;
  return 0;
}

/**
 * The week as one winding line of points (7. 12.): everything to get done this week, with no days.
 * All grey at first; what is done takes its subject's colour, so colour is the reward. Size says
 * effort. A fixed date is a star with its day in a dashed red ring. A click on a point shows what
 * it is, and there he ticks it off himself.
 */
export function Lichterkette({
  lichter,
  onOeffne,
  onAbhaken,
  hier,
  info,
  oeffnen = "Zur Aufgabe",
}: {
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
  // One connected line with a fixed step (8. 12.). All in one row while the width holds them; narrower, it winds.
  const [rahmen, setRahmen] = useState<HTMLElement | null>(null);
  const [breit, setBreit] = useState(1200);
  const flaecheRef = useRef<HTMLDivElement>(null);
  const karteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!rahmen || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setBreit(rahmen.clientWidth || 1200));
    ro.observe(rahmen);
    return () => ro.disconnect();
  }, [rahmen]);
  // As many points in a row as the width holds; narrower, the line winds in half circles.
  // A single point is a row of one, so it stands in the middle.
  const je = lichter.length <= 1 ? 1 : Math.max(2, Math.min(lichter.length, Math.floor((breit - 2 * RAND) / SCHRITT) + 1));
  // One unit is one pixel, so the points keep their size whatever the width.
  const weite = 2 * RAND + (je - 1) * SCHRITT;
  const reihen = Math.ceil(lichter.length / je);
  const hoehe = OBEN + (reihen - 1) * REIHE + 60;
  const an = lichter.filter((l) => l.fertig && !l.fest).length;
  const zuTun = lichter.filter((l) => !l.fest).length;
  const gewaehlt = lichter.findIndex((l) => l.id === offen);
  const g = gewaehlt >= 0 ? lichter[gewaehlt] : null;
  const go = g ? ort(gewaehlt, je) : null;
  useLayoutEffect(() => {
    if (lichter.length === 0 || !go) return;
    const goX = go.x;
    const spalteEl = rahmen?.closest?.(".home-links, .ansicht.heute, .hauptbereich") ?? null;
    const aktualisiere = () => {
      const flaeche = flaecheRef.current;
      const karte = karteRef.current;
      if (!flaeche || !karte) return;
      const f = flaeche.getBoundingClientRect();
      const k = karte.getBoundingClientRect();
      if (f.width <= 0 || k.width <= 0) return;
      const r = rahmen?.getBoundingClientRect();
      const spalte = spalteEl?.getBoundingClientRect();
      const vw = window.innerWidth || f.right;
      const punktX = f.left + (goX / weite) * f.width;
      const randLinks = Math.max(
        8,
        r && r.width > 0 ? r.left + 8 : 8,
        spalte && spalte.width > 0 ? spalte.left + 8 : 8,
      );
      const randRechts = Math.min(
        vw - 8,
        r && r.width > 0 ? r.right - 8 : vw - 8,
        spalte && spalte.width > 0 ? spalte.right - 8 : vw - 8,
      );
      const schub = klemmeKarte(punktX, k.width, randLinks, randRechts);
      karte.style.setProperty("--lk-schub", `${schub}px`);
    };
    aktualisiere();
    window.addEventListener("resize", aktualisiere);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(aktualisiere) : null;
    if (ro) {
      if (rahmen) ro.observe(rahmen);
      if (spalteEl && spalteEl !== rahmen) ro.observe(spalteEl);
    }
    return () => {
      window.removeEventListener("resize", aktualisiere);
      ro?.disconnect();
    };
  }, [lichter.length, offen, breit, g?.id, go?.x, weite, rahmen]);
  if (lichter.length === 0) return null;
  const gr = g ? (g.fest ? 18 : radius(g.gewicht, zuTun)) : 0;
  // Clear the point radius, its label, and (in the year view) the "0/10" line plus the card's tip.
  const karteAbstand = gr + (g?.marke && g?.stand ? 50 : 34);
  return (
    <figure ref={setRahmen} className="lichterkette" data-alle={zuTun > 0 && an === zuTun ? "" : undefined} aria-label={`Deine Woche: ${an} von ${zuTun} geschafft`}>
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
      <div ref={flaecheRef} className="lk-flaeche" style={{ width: `min(100%, ${weite}px)` }}>
      <svg viewBox={`0 0 ${weite} ${hoehe}`} role="list">
        <path className="lk-kabel" d={linie(lichter.length, je)} />
        {/* Between two done points the line takes both colours, mixed in the middle (7. 12.). */}
        {lichter.map((l, i) => {
          const v = lichter[i - 1];
          if (!v?.fertig || !l.fertig) return null;
          const a = ort(i - 1, je);
          const b = ort(i, je);
          return (
            <g key={`s${l.id}`}>
              <linearGradient id={`lk-g-${i}`} gradientUnits="userSpaceOnUse" x1={a.x} y1={a.y} x2={b.x} y2={b.y || a.y + 0.01}>
                <stop offset="0" style={{ stopColor: v.farbe ?? "var(--ok)" }} />
                <stop offset="1" style={{ stopColor: l.farbe ?? "var(--ok)" }} />
              </linearGradient>
              <path className="lk-stueck" pathLength={2} stroke={`url(#lk-g-${i})`} d={`M ${a.x} ${a.y}${stueck(i, je)}`} />
            </g>
          );
        })}
        {lichter.map((l, i) => {
          const { x, y } = ort(i, je);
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
              {l.fertig && (
                // Sparks around a done point: they fly out once and are gone.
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
                  ) : zeichen(l.titel) ? (
                    <svg className="lk-zeichen" x={x - r * 0.55} y={y - r * 0.55} width={r * 1.1} height={r * 1.1} viewBox="0 0 18 18">
                      <SymbolBild name={zeichen(l.titel)!} />
                    </svg>
                  ) : (
                    <circle className="lk-kern" cx={x} cy={y} r={r * 0.3} />
                  )}
                  {!l.marke && (
                    <text className="lk-datum lk-marke" x={x} y={y + r + 18} textAnchor="middle">
                      {[l.fach, nummer(l.titel)].filter(Boolean).join(" · ")}
                    </text>
                  )}
                  {l.marke && (
                    <text className="lk-datum lk-marke" x={x} y={y + r + 18} textAnchor="middle">
                      {l.marke}
                      {/* A week says how far it is, right under its name. */}
                      {l.stand && (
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
          ref={karteRef}
          className="lk-karte"
          role="dialog"
          aria-label={g.titel}
          key={g.id}
          // Centered directly under its point, clamped within viewport margins.
          style={{
            borderColor: g.farbe,
            left: `${(go.x / weite) * 100}%`,
            top: `${((go.y + karteAbstand) / hoehe) * 100}%`,
          }}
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
          {g.fest ? (
            <p className="klein lk-karte-fest">Fixer Termin: {g.fest}</p>
          ) : (
            <div className="lk-karte-knoepfe">
              {g.fertig ? (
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

    </figure>
  );
}
