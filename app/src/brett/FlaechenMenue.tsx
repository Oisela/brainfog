import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { istImeKomposition } from "../layout/tastatur";
import { enthaelt as textEnthaelt, normalisiere } from "../lernen/liste";
import { DateiBaum, type SuchDatei } from "../tutor/DateiBaum";
import "./flaeche.css";

// The right-click menu of the plane and of chosen tiles (0.8.9, A6; docs/nachbau/obsidian-canvas.md,
// Teil 6): groups of rows split by lines, a symbol left of each, arrow keys, Esc and a click beside it close.

export type Zeile = {
  name: string;
  symbol: Parameters<typeof SymbolBild>[0]["name"];
  tu: () => void;
  aus?: boolean;
  /** A row that is switched on or off. */
  haken?: boolean;
  titel?: string;
};

/** One hit of a search over the Cortex. */
export type Treffer = { name: string; pfad: string; waehle: () => void };

/** What the menu holds: rows, the picker of "Datei einfügen", or a search over pictures and whiteboards. */
export type Inhalt =
  | { art: "zeilen"; gruppen: { name: string; zeilen: Zeile[] }[] }
  | { art: "datei"; cortex?: string; laden: () => Promise<SuchDatei[]>; waehle: (eintrag: SuchDatei) => void }
  | { art: "suche"; name: string; treffer: () => Promise<Treffer[]> };

/** At most this many hits stand in the list; typing narrows it. */
const HOECHSTENS = 30;
const MENUE_RAND = 8;

export type Rechteck = { links: number; oben: number; breite: number; hoehe: number };

const schneidet = (a: Rechteck, b: Rechteck) =>
  a.links < b.links + b.breite && a.links + a.breite > b.links && a.oben < b.oben + b.hoehe && a.oben + a.hoehe > b.oben;

const enthaelt = (r: Rechteck, links: number, oben: number) =>
  links >= r.links && links <= r.links + r.breite && oben >= r.oben && oben <= r.oben + r.hoehe;

/**
 * Clamps the menu into its parent plane and shifts it outside `.brett-pdf` tiles clicked from
 * outside, choosing the nearest non-overlapping edge (left, right, above, below) (#2602).
 */
export function menuePlatz({
  links,
  oben,
  breite,
  hoehe,
  flaecheB,
  flaecheH,
  sperren = [],
}: {
  links: number;
  oben: number;
  breite: number;
  hoehe: number;
  flaecheB: number;
  flaecheH: number;
  sperren?: Rechteck[];
}): { links: number; oben: number } {
  const klemme = (l: number, o: number): Rechteck => ({
    links: Math.max(MENUE_RAND, Math.min(l, flaecheB - breite - MENUE_RAND)),
    oben: Math.max(MENUE_RAND, Math.min(o, flaecheH - hoehe - MENUE_RAND)),
    breite,
    hoehe,
  });
  const wunsch = klemme(links, oben);
  const aktivSperren = sperren.filter((s) => !enthaelt(s, links, oben));
  if (!aktivSperren.some((s) => schneidet(wunsch, s))) return { links: wunsch.links, oben: wunsch.oben };
  const kandidaten: Rechteck[] = [];
  for (const s of aktivSperren) {
    if (!schneidet(wunsch, s)) continue;
    kandidaten.push(
      klemme(s.links - breite - MENUE_RAND, wunsch.oben),
      klemme(s.links + s.breite + MENUE_RAND, wunsch.oben),
      klemme(wunsch.links, s.oben - hoehe - MENUE_RAND),
      klemme(wunsch.links, s.oben + s.hoehe + MENUE_RAND),
    );
  }
  const frei = kandidaten.filter((k) => !aktivSperren.some((s) => schneidet(k, s)));
  if (!frei.length) return { links: wunsch.links, oben: wunsch.oben };
  frei.sort((a, b) => Math.hypot(a.links - wunsch.links, a.oben - wunsch.oben) - Math.hypot(b.links - wunsch.links, b.oben - wunsch.oben));
  return { links: frei[0].links, oben: frei[0].oben };
}

/** The part of the board from left to right that the sidebar leaves free, in the board's own coordinates. */
export function freierStreifen(brett: Pick<DOMRect, "left" | "right" | "width">, leiste?: Pick<DOMRect, "left" | "right" | "width">): { von: number; bis: number } {
  const ganz = { von: 0, bis: brett.width };
  if (!leiste?.width || leiste.right <= brett.left || leiste.left >= brett.right) return ganz;
  const streifen = leiste.left > brett.left ? { von: 0, bis: leiste.left - brett.left } : { von: leiste.right - brett.left, bis: brett.width };
  // Dragged over nearly the whole board there is no part to stay in.
  return streifen.bis - streifen.von < 160 ? ganz : streifen;
}

export function FlaechenMenue({ links, oben, inhalt, zu }: { links: number; oben: number; inhalt: Inhalt; zu: () => void }) {
  const huelle = useRef<HTMLDivElement>(null);
  const [ort, setOrt] = useState({ links, oben });
  useLayoutEffect(() => {
    const el = huelle.current;
    const p = el?.offsetParent as HTMLElement | null;
    if (!el || !p || !p.clientWidth || !p.clientHeight) return setOrt({ links, oben });
    const pr = p.getBoundingClientRect();
    // In a narrow window the sidebar with the PDF lies over the board: the menu stays in the part he sees.
    const frei = freierStreifen(pr, document.querySelector(".wb-pdf")?.getBoundingClientRect());
    const platz = frei.bis - frei.von - 2 * MENUE_RAND;
    el.style.minWidth = `min(15rem, ${platz}px)`;
    el.style.maxWidth = `min(22rem, ${platz}px)`;
    const sperren: Rechteck[] =
      pr.width > 0 && pr.height > 0
        ? [...p.querySelectorAll<HTMLElement>(".brett-pdf")].flatMap((pdf) => {
            const r = pdf.getBoundingClientRect();
            return r.width > 0 && r.height > 0 ? [{ links: r.left - pr.left - frei.von, oben: r.top - pr.top, breite: r.width, hoehe: r.height }] : [];
          })
        : [];
    const ziel = menuePlatz({ links: links - frei.von, oben, breite: el.offsetWidth, hoehe: el.offsetHeight, flaecheB: frei.bis - frei.von, flaecheH: p.clientHeight, sperren });
    setOrt({ links: ziel.links + frei.von, oben: ziel.oben });
  }, [links, oben, inhalt.art]);
  useEffect(() => {
    const daneben = (e: PointerEvent) => {
      if (!huelle.current?.contains(e.target as Node)) zu();
    };
    document.addEventListener("pointerdown", daneben, true);
    return () => document.removeEventListener("pointerdown", daneben, true);
  }, [zu]);
  // Only when it opens or turns into a search: a new state of the board must not move the focus.
  useEffect(() => {
    if (inhalt.art === "zeilen") huelle.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
  }, [inhalt.art]);
  const taste = (e: KeyboardEvent) => {
    // The board's own keys (arrows pan, Delete removes) stay out while the menu is open.
    e.stopPropagation();
    if (e.key === "Escape" && !istImeKomposition(e)) {
      e.preventDefault();
      return zu();
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const p = [...(huelle.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled]), [role="option"]') ?? [])];
    if (!p.length) return;
    e.preventDefault();
    const i = p.indexOf(document.activeElement as HTMLElement);
    p[(i + (e.key === "ArrowDown" ? 1 : -1) + p.length) % p.length]?.focus();
  };
  const halt = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <div
      ref={huelle}
      className="flaechen-menue"
      style={{ left: ort.links, top: ort.oben }}
      onKeyDown={taste}
      onPointerDown={halt}
      onClick={halt}
      onDoubleClick={halt}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {inhalt.art === "zeilen" ? (
        <div role="menu" aria-label="Whiteboard">
          {inhalt.gruppen.map((g, i) => [
            i > 0 && <div key={`${g.name}-trenner`} role="separator" className="flaechen-menue-trenner" />,
            <div key={g.name} role="group" aria-label={g.name}>
              {g.zeilen.map((z) => (
                <button
                  key={z.name}
                  type="button"
                  role={z.haken === undefined ? "menuitem" : "menuitemcheckbox"}
                  aria-checked={z.haken}
                  className="flaechen-menue-zeile"
                  disabled={z.aus}
                  title={z.titel}
                  onClick={() => {
                    zu();
                    z.tu();
                  }}
                >
                  <SymbolBild name={z.symbol} />
                  <span>{z.name}</span>
                  {z.haken && <SymbolBild name="haken" />}
                </button>
              ))}
            </div>,
          ])}
        </div>
      ) : inhalt.art === "datei" ? (
        <DateiWahl cortex={inhalt.cortex} laden={inhalt.laden} waehle={inhalt.waehle} zu={zu} />
      ) : (
        <Suche key={inhalt.name} name={inhalt.name} treffer={inhalt.treffer} zu={zu} />
      )}
    </div>
  );
}

function DateiWahl({ cortex, laden, waehle, zu }: { cortex?: string; laden: () => Promise<SuchDatei[]>; waehle: (eintrag: SuchDatei) => void; zu: () => void }) {
  const [alle, setAlle] = useState<SuchDatei[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Read once when the picker opens; the parent hands a new function with every render.
  const ladenRef = useRef(laden);
  useEffect(() => {
    let aus = false;
    ladenRef.current().then(
      (l) => aus || setAlle(l),
      (f) => aus || setFehler(String(f)),
    );
    return () => {
      aus = true;
    };
  }, []);
  return (
    <div className="flaechen-datei">
      <DateiBaum
        alle={alle}
        cortex={cortex}
        fehler={fehler}
        onWaehle={(e) => {
          zu();
          waehle(e);
        }}
      />
    </div>
  );
}

function Suche({ name, treffer, zu }: { name: string; treffer: () => Promise<Treffer[]>; zu: () => void }) {
  const [sprache] = useAppSprache();
  const [alle, setAlle] = useState<Treffer[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [text, setText] = useState("");
  // Read once when the search opens; the parent hands a new function with every render.
  const laden = useRef(treffer);
  useEffect(() => {
    let aus = false;
    laden.current().then(
      (t) => aus || setAlle(t),
      (f) => aus || setFehler(String(f)),
    );
    return () => {
      aus = true;
    };
  }, []);
  const worte = normalisiere(text).split(/\s+/).filter(Boolean);
  const passend = (alle ?? [])
    .filter((t) => {
      const pfad = normalisiere(t.pfad);
      return worte.every((w) => textEnthaelt(pfad, w));
    })
    .slice(0, HOECHSTENS);
  const nimm = (t: Treffer) => {
    zu();
    t.waehle();
  };
  return (
    <div className="flaechen-suche">
      <input
        autoFocus
        aria-label={name}
        placeholder={uebersetze(sprache, "Suchen …", "Search …")}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && text && !istImeKomposition(e)) {
            e.preventDefault();
            e.stopPropagation();
            e.nativeEvent.stopPropagation();
            setText("");
          } else if (e.key === "Enter" && passend[0]) {
            e.preventDefault();
            nimm(passend[0]);
          }
        }}
      />
      {fehler ? (
        <p role="alert">{fehler}</p>
      ) : !alle ? (
        <p className="gedaempft">{uebersetze(sprache, "Lädt …", "Loading …")}</p>
      ) : passend.length === 0 ? (
        <p className="gedaempft">{uebersetze(sprache, "Nichts gefunden.", "Nothing found.")}</p>
      ) : (
        <div role="listbox" aria-label={name}>
          {passend.map((t) => (
            <button key={t.pfad} type="button" role="option" aria-selected={false} className="flaechen-menue-zeile" title={t.pfad} onClick={() => nimm(t)}>
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
