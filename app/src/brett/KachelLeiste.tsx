import { useState, type ReactNode, type Ref } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { farbe } from "./karten";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { Farbe } from "../../../typen/Farbe";
import "./kachel-leiste.css";

// The bar above the chosen tile (0.8.9, A1; docs/nachbau/obsidian-canvas.md, Teil 1). Behaviour
// after Obsidian Canvas, nothing taken from it. Later pieces add their buttons (A2 "Bearbeiten" of a note).

/** The fixed colors of the format (seven strong, then the soft ones of 0.8.20), no color first; no own color (24. 11.). */
export const FARBWAHL: [Farbe | null, string][] = [
  [null, "Keine Farbe"],
  ["accent", "Akzent"],
  ["gruen", "Grün"],
  ["orange", "Orange"],
  ["pink", "Pink"],
  ["rot", "Rot"],
  ["ink", "Tinte"],
  ["muted", "Grau"],
  ["gelb", "Gelb"],
  ["blau", "Blau"],
  ["himmelblau", "Himmelblau"],
  ["tuerkis", "Türkis"],
  ["hellgruen", "Hellgrün"],
  ["mint", "Mint"],
  ["sand", "Sand"],
  ["pfirsich", "Pfirsich"],
  ["rosa", "Rosa"],
  ["lila", "Lila"],
  ["lavendel", "Lavendel"],
];

// Text and formulas show their color as the color of the writing (Zeichenregel 6), drawings and
// boxes draw in it: only the other tiles get a frame and a tint.
const OHNE_RAHMEN = new Set(["text", "formel", "zeile", "kasten", "pfeil", "pfad", "strich", "gruppe"]);
export const mitRahmen = (el: BrettLiegend) => !OHNE_RAHMEN.has(el.art);

/** The file a tile shows, with its ending, for the grey name above it; the file tiles of A2 to A4 add a row. */
export function dateiname(el: BrettLiegend): string | undefined {
  return el.art === "bild" ? el.pfad.split("/").at(-1) : undefined;
}

/** Extra screen-pixel lift for tiles with a `.kachel-datei` label above them (up to 36 px world height + 8 px gap vs. 24 px base lift, #2436). */
export function ueberDemNamen(el: BrettLiegend, k: number): number {
  return el.art === "notiz" || el.art === "pdf" || el.art === "loesungsblatt" || dateiname(el) ? Math.max(0, 36 * k - 16) : 0;
}

const LEISTE_H = 30;
const LEISTE_B = 160;
const LEISTE_ABSTAND = 24;
const LEISTE_LUFT = 4;

export type LeisteSeite = "links" | "rechts";

/** Keeps `.kachel-leiste` outside the tile (above, below, or beside tall tiles) and clear of floating bars and viewport edges (#2520, #2602). */
export function leistePlatz({
  oben,
  kachelOben,
  kachelUnten,
  minOben,
  maxUnten,
  links,
  kachelLinks,
  kachelRechts,
  minLinks,
  maxRechts,
  breite = LEISTE_B,
}: {
  oben: number;
  kachelOben: number;
  kachelUnten: number;
  minOben: number;
  maxUnten: number;
  links?: number;
  kachelLinks?: number;
  kachelRechts?: number;
  minLinks?: number;
  maxRechts?: number;
  breite?: number;
}): { oben: number; unterhalb: boolean; links?: number; seite?: LeisteSeite } {
  const klemmeX = (x: number) => {
    if (minLinks === undefined || maxRechts === undefined || maxRechts - minLinks < breite + 2 * LEISTE_LUFT) return x;
    return Math.max(minLinks + breite / 2 + LEISTE_LUFT, Math.min(x, maxRechts - breite / 2 - LEISTE_LUFT));
  };
  const mitLinks = links !== undefined ? { links: klemmeX(links) } : {};
  if (minOben <= 0 || oben - LEISTE_ABSTAND - LEISTE_H >= minOben) return { oben, unterhalb: false, ...mitLinks };
  const unten = kachelUnten + 2 * LEISTE_LUFT;
  if (unten >= minOben && unten + LEISTE_H <= maxUnten - LEISTE_LUFT) return { oben: unten, unterhalb: true, ...mitLinks };
  const nebenY = Math.max(minOben, Math.min(Math.max(minOben, kachelOben + LEISTE_LUFT), maxUnten - LEISTE_H - LEISTE_LUFT));
  if (kachelLinks !== undefined && kachelRechts !== undefined && minLinks !== undefined && maxRechts !== undefined) {
    const rechts = kachelRechts + 2 * LEISTE_LUFT;
    if (rechts >= minLinks + LEISTE_LUFT && rechts + breite <= maxRechts - LEISTE_LUFT) {
      return { oben: nebenY, unterhalb: true, links: rechts, seite: "rechts" };
    }
    const linksKante = kachelLinks - 2 * LEISTE_LUFT;
    if (linksKante - breite >= minLinks + LEISTE_LUFT && linksKante <= maxRechts - LEISTE_LUFT) {
      return { oben: nebenY, unterhalb: true, links: linksKante, seite: "links" };
    }
  }
  // All four sides blocked (tile fills viewport): place just below the top edge, never over `.lb-kopf` or `.wb-werkzeuge`.
  return { oben: Math.max(minOben, kachelOben + LEISTE_LUFT), unterhalb: true, ...mitLinks };
}

/**
 * The floating bar, its middle at (`links`, `oben`) on screen, above the tile: remove, color, zoom,
 * and "Bearbeiten" when `bearbeite` is given. A connection (`art`) brings its own buttons as
 * `children`, and `gesperrt` when the tutor laid it. Its own clicks never reach the board below.
 */
export function KachelLeiste({
  el,
  links,
  oben,
  unterhalb = false,
  seite,
  knotenRef,
  entferne,
  zoome,
  faerbe,
  bearbeite,
  oeffneDatei,
  art = "Kachel",
  gesperrt = false,
  children,
}: {
  el: Pick<BrettLiegend, "farbe">;
  links: number;
  oben: number;
  unterhalb?: boolean;
  seite?: LeisteSeite;
  knotenRef?: Ref<HTMLDivElement>;
  entferne: () => void;
  zoome: () => void;
  faerbe: (f: Farbe | null) => void;
  bearbeite?: () => void;
  oeffneDatei?: () => void;
  art?: "Kachel" | "Verbindung";
  gesperrt?: boolean;
  children?: ReactNode;
}) {
  const [offen, setOffen] = useState(false);
  // An unknown color word draws as none (bretter.md), so it is marked as none.
  const jetzt = farbe(el.farbe) ? el.farbe : null;
  const halt = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <div
      ref={knotenRef}
      className={`kachel-leiste${unterhalb ? " unterhalb" : ""}${seite ? ` ${seite}` : ""}`}
      style={{ left: links, top: oben }}
      onPointerDown={halt}
      onDoubleClick={halt}
    >
      <div role="toolbar" aria-label={art} className="kachel-leiste-knoepfe">
        <button type="button" aria-label="Entfernen" title="Entfernen" onClick={entferne} disabled={gesperrt}>
          <SymbolBild name="papierkorb" />
        </button>
        <button type="button" aria-label="Farbe" title="Farbe" aria-expanded={offen} disabled={gesperrt} onClick={() => setOffen((o) => !o)}>
          <span className={`kachel-farbpunkt${jetzt ? "" : " keine"}`} style={{ color: farbe(jetzt) }} aria-hidden="true" />
        </button>
        <button type="button" aria-label="Auf die Kachel zoomen" title="Auf die Kachel zoomen" onClick={zoome}>
          <SymbolBild name="vergroessern" />
        </button>
        {bearbeite && (
          <button type="button" aria-label="Bearbeiten" title="Bearbeiten" onClick={bearbeite}>
            <SymbolBild name="stift" />
          </button>
        )}
        {oeffneDatei && (
          <button type="button" aria-label="Datei öffnen" title="Datei öffnen" onClick={oeffneDatei}>
            <SymbolBild name="oeffnen" />
          </button>
        )}
        {children}
      </div>
      {offen && (
        <div className="kachel-farben" role="group" aria-label={`Farbe der ${art}`}>
          {FARBWAHL.map(([f, name]) => (
            <button
              key={name}
              type="button"
              aria-label={name}
              aria-pressed={f === jetzt}
              className={`kachel-farbpunkt${f ? "" : " keine"}`}
              style={{ color: farbe(f) }}
              onClick={() => {
                setOffen(false);
                faerbe(f);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
