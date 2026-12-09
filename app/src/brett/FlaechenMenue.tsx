import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { SymbolBild } from "../design/SymbolBild";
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

/** What the menu holds: rows, or a search the row "… aus Cortex hinzufügen" opened. */
export type Inhalt = { art: "zeilen"; gruppen: { name: string; zeilen: Zeile[] }[] } | { art: "suche"; name: string; treffer: () => Promise<Treffer[]> };

/** At most this many hits stand in the list; typing narrows it. */
const HOECHSTENS = 30;

export function FlaechenMenue({ links, oben, inhalt, zu }: { links: number; oben: number; inhalt: Inhalt; zu: () => void }) {
  const huelle = useRef<HTMLDivElement>(null);
  const [ort, setOrt] = useState({ links, oben });
  useLayoutEffect(() => {
    const el = huelle.current;
    const p = el?.offsetParent as HTMLElement | null;
    if (!el || !p || !p.clientWidth || !p.clientHeight) return setOrt({ links, oben });
    const l = Math.max(8, Math.min(links, p.clientWidth - el.offsetWidth - 8));
    const o = Math.max(8, Math.min(oben, p.clientHeight - el.offsetHeight - 8));
    setOrt({ links: l, oben: o });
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
    if (e.key === "Escape") {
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
      ) : (
        <Suche key={inhalt.name} name={inhalt.name} treffer={inhalt.treffer} zu={zu} />
      )}
    </div>
  );
}

function Suche({ name, treffer, zu }: { name: string; treffer: () => Promise<Treffer[]>; zu: () => void }) {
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
  const worte = text.toLowerCase().split(/\s+/).filter(Boolean);
  const passend = (alle ?? []).filter((t) => worte.every((w) => t.pfad.toLowerCase().includes(w))).slice(0, HOECHSTENS);
  const nimm = (t: Treffer) => {
    zu();
    t.waehle();
  };
  return (
    <div className="flaechen-suche">
      <input
        autoFocus
        aria-label={name}
        placeholder="Suchen …"
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && passend[0]) {
            e.preventDefault();
            nimm(passend[0]);
          }
        }}
      />
      {fehler ? (
        <p role="alert">{fehler}</p>
      ) : !alle ? (
        <p className="gedaempft">Lädt …</p>
      ) : passend.length === 0 ? (
        <p className="gedaempft">Nichts gefunden.</p>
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
