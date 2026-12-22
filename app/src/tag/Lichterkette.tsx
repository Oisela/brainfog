import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { obersterDialog } from "../design/Dialog";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import { istTextfeld } from "../layout/tastatur";
import "./lichterkette.css";

/** The kind of a point by its words, as the sign the app uses for it everywhere. */
const zeichen = (titel: string): SymbolName | null =>
  /übung|blatt|aufgabe/i.test(titel)
    ? "aufgaben"
    : /vorlesung|lektion|kapitel|skript/i.test(titel)
      ? "buch"
      : /karte|wiederhol/i.test(titel)
        ? "kopieren"
        : null;

/** „3.1“ out of „Übungsblatt 3.1 rechnen“ and „1.3“ out of „QM Blatt 1, 1.3“: the short word under a point. */
export function nummer(titel: string): string {
  const ohneKlammer = titel.replace(/\([^)]*\)/g, "");
  const treffer = ohneKlammer.match(/\d+(?:\.\d+)*[a-z]?(?![a-zA-Z0-9])/g) ?? titel.match(/\d+(?:\.\d+)*[a-z]?(?![a-zA-Z0-9])/g);
  return treffer?.at(-1) ?? "";
}

/** One point of the week: something to get done, or a fixed date (a diamond milestone). */
export interface Licht {
  id: string;
  titel: string;
  /** The subject's colour: it shows only once the point is done. */
  farbe?: string;
  fach?: string;
  fertig: boolean;
  /** Share of the week's effort, 0 to 1: the bigger, the bigger the point. */
  gewicht: number;
  /** A fixed date (exam, deadline): a rust diamond with its day, e.g. "Fr 12.". */
  fest?: string;
  /** Where the learner stands with it, in words: "noch offen", "mit Hilfe geschafft". */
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
const OBEN = 48;
/** The room one point takes along the line, in pixels. */
const SCHRITT = 84;
const FEST_RADIUS = 15;

/** Radius of a point: the smallest stays clickable (24 px), the biggest leaves airy room along the line. */
export const radius = (gewicht: number, anzahl: number): number =>
  Math.max(12, Math.min(26, 12 + 12 * Math.sqrt(Math.min(1, gewicht * Math.max(1, anzahl)) / 3)));

/** A crisp geometric diamond for fixed dates and exams. */
const raute = (cx: number, cy: number, r: number): string =>
  `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;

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
 * The week as one calm winding line of nodes: open points stay quiet on the sheet surface,
 * today's points carry a soft accent tint, completed ones fill with their subject's colour,
 * and fixed dates stand out as rust diamonds.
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
  /** The point last worked on: it is marked, so the next step is clear. */
  hier?: string | null;
  /** Reads what a point is about, for its card. */
  info?: (id: string) => Promise<LichtInfo | null>;
}) {
  const [offen, setOffen] = useState<string | null>(null);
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
      if (e.type === "pointerdown" && (e.target as Element | null)?.closest?.(".lk-info, .lk-legende")) return;
      setLegende(false);
    };
    document.addEventListener("pointerdown", zu, true);
    document.addEventListener("keydown", zu, true);
    return () => {
      document.removeEventListener("pointerdown", zu, true);
      document.removeEventListener("keydown", zu, true);
    };
  }, [legende]);

  useEffect(() => {
    if (!offen || legende) return;
    const beiEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || istTextfeld(e.target) || obersterDialog()) return;
      e.preventDefault();
      e.stopPropagation();
      setOffen(null);
    };
    document.addEventListener("keydown", beiEsc);
    return () => document.removeEventListener("keydown", beiEsc);
  }, [offen, legende]);

  // One connected line with a fixed step. All in one row while the width holds them; narrower, it winds.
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

  const je = lichter.length <= 1 ? 1 : Math.max(2, Math.min(lichter.length, Math.floor((breit - 2 * RAND) / SCHRITT) + 1));
  const weite = 2 * RAND + (je - 1) * SCHRITT;
  const reihen = Math.ceil(lichter.length / je);
  const hoehe = OBEN + (reihen - 1) * REIHE + 64;
  const { an, zuTun } = useMemo(() => {
    let erledigt = 0;
    let gesamt = 0;
    for (const l of lichter) {
      if (l.fest) continue;
      gesamt += 1;
      if (l.fertig) erledigt += 1;
    }
    return { an: erledigt, zuTun: gesamt };
  }, [lichter]);
  const kabelPfad = useMemo(() => (lichter.length > 0 ? linie(lichter.length, je) : ""), [lichter.length, je]);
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
  const gr = g ? (g.fest ? FEST_RADIUS : radius(g.gewicht, zuTun)) : 0;
  // Clear the point radius, its label, and (in the year view) the "0/10" line plus the card's tip.
  const karteAbstand = gr + (g?.marke && g?.stand ? 52 : 36);

  return (
    <figure
      ref={setRahmen}
      className="lichterkette"
      data-alle={zuTun > 0 && an === zuTun ? "" : undefined}
      aria-label={`Deine Woche: ${an} von ${zuTun} geschafft`}
    >
      <div ref={flaecheRef} className="lk-flaeche" style={{ width: `min(100%, ${weite}px)` }}>
        <svg className="lk-svg" viewBox={`0 0 ${weite} ${hoehe}`} role="list">
          <path className="lk-kabel" d={kabelPfad} />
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
            const r = l.fest ? FEST_RADIUS : radius(l.gewicht, zuTun);
            const symbol = !l.fest && !l.fertig ? zeichen(l.titel) : null;
            const symbolGroesse = Math.round(Math.min(18, Math.max(12, r * 0.9)));
            const istHier = l.id === hier && !l.fertig;
            const istOffen = l.id === offen;
            const name = `${l.fach ? `${l.fach}: ` : ""}${l.titel}${l.fest ? `, fix am ${l.fest}` : l.fertig ? ", geschafft" : ""}`;
            return (
              <g
                key={l.id}
                role="listitem"
                className="lk-licht"
                data-an={l.fertig ? "" : undefined}
                data-fest={l.fest ? "" : undefined}
                data-offen={istOffen ? "" : undefined}
                data-hier={istHier ? "" : undefined}
                data-heute={l.heute && !l.fertig ? "" : undefined}
                style={l.farbe ? { color: l.farbe } : undefined}
                tabIndex={0}
                aria-label={name}
                onClick={() => setOffen(istOffen ? null : l.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setOffen(istOffen ? null : l.id);
                  }
                }}
              >
                {l.fest ? (
                  <>
                    {istOffen && <polygon className="lk-wahl" points={raute(x, y, r + 4.5)} />}
                    <polygon className="lk-birne" points={raute(x, y, r)} />
                    {l.fertig ? (
                      <polyline
                        className="lk-haken"
                        points={`${x - 4.5},${y + 0.5} ${x - 1},${y + 4} ${x + 5},${y - 3.5}`}
                      />
                    ) : (
                      <circle className="lk-fest-kern" cx={x} cy={y} r={3} />
                    )}
                    <text className="lk-datum lk-datum-fest" x={x} y={y + r + 18} textAnchor="middle">
                      {l.fest}
                    </text>
                  </>
                ) : (
                  <>
                    {istHier && (
                      <>
                        <circle className="lk-hier" cx={x} cy={y} r={r + 5} />
                        <text className="lk-hier-wort" x={x} y={y - r - 12} textAnchor="middle">
                          hier weiter
                        </text>
                      </>
                    )}
                    {!istHier && istOffen && <circle className="lk-wahl" cx={x} cy={y} r={r + 4.5} />}
                    {l.fertig && <circle className="lk-hof" cx={x} cy={y} r={r + 3.5} />}
                    <circle className="lk-birne" cx={x} cy={y} r={r} />
                    {l.fertig ? (
                      <polyline
                        className="lk-haken"
                        points={`${x - r * 0.34},${y + r * 0.02} ${x - r * 0.08},${y + r * 0.28} ${x + r * 0.36},${y - r * 0.24}`}
                      />
                    ) : symbol ? (
                      <g className="lk-zeichen" transform={`translate(${x - symbolGroesse / 2}, ${y - symbolGroesse / 2})`}>
                        <SymbolBild name={symbol} groesse={symbolGroesse} />
                      </g>
                    ) : (
                      <circle className="lk-kern" cx={x} cy={y} r={Math.min(3.5, Math.max(2.5, r * 0.2))} />
                    )}
                    {!l.marke && (
                      <text className="lk-datum lk-marke" x={x} y={y + r + 18} textAnchor="middle">
                        {[l.fach, nummer(l.titel)].filter(Boolean).join(" · ")}
                      </text>
                    )}
                    {l.marke && (
                      <text className="lk-datum lk-marke" x={x} y={y + r + 18} textAnchor="middle">
                        {l.marke}
                        {l.stand && (
                          <tspan x={x} dy="1.3em" className="lk-marke-stand">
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
            style={{
              left: `${(go.x / weite) * 100}%`,
              top: `${((go.y + karteAbstand) / hoehe) * 100}%`,
            }}
          >
            <div className="lk-karte-kopf">
              {g.fach && (
                <b className="klein lk-karte-fach" style={g.farbe ? { color: g.farbe } : undefined}>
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
                  {oeffnen}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      <button
        type="button"
        className="lk-info"
        aria-label="Was die Zeichen bedeuten"
        aria-expanded={legende}
        onClick={() => setLegende(!legende)}
      >
        <SymbolBild name="info" groesse={16} />
      </button>
      {legende && (
        <ul className="lk-legende klein" role="note">
          <li>
            <i className="lk-l-offen" /> offen
          </li>
          <li>
            <i className="lk-l-heute" /> heute
          </li>
          <li>
            <i className="lk-l-an" /> geschafft
          </li>
          <li>
            <i className="lk-l-gross" /> groß = viel Aufwand
          </li>
          <li>
            <i className="lk-l-fest" /> fixer Termin
          </li>
          <li className="lk-l-trenn">
            <span className="lk-l-symbol">
              <SymbolBild name="aufgaben" groesse={14} />
            </span>
            Übung / Blatt / Aufgabe
          </li>
          <li>
            <span className="lk-l-symbol">
              <SymbolBild name="buch" groesse={14} />
            </span>
            Vorlesung / Lektion / Kapitel / Skript
          </li>
          <li>
            <span className="lk-l-symbol">
              <SymbolBild name="kopieren" groesse={14} />
            </span>
            Karte / Wiederholung
          </li>
        </ul>
      )}
    </figure>
  );
}
