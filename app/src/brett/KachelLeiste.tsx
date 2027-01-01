import { useState, type ReactNode } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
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

const FARBWAHL_EN: Record<string, string> = {
  "Keine Farbe": "No color",
  Akzent: "Accent",
  Grün: "Green",
  Orange: "Orange",
  Pink: "Pink",
  Rot: "Red",
  Tinte: "Ink",
  Grau: "Gray",
  Gelb: "Yellow",
  Blau: "Blue",
  Himmelblau: "Sky blue",
  Türkis: "Teal",
  Hellgrün: "Light green",
  Mint: "Mint",
  Sand: "Sand",
  Pfirsich: "Peach",
  Rosa: "Rose",
  Lila: "Purple",
  Lavendel: "Lavender",
};

// Text and formulas show their color as the color of the writing (Zeichenregel 6), drawings and
// boxes draw in it: only the other tiles get a frame and a tint.
const OHNE_RAHMEN = new Set(["text", "formel", "zeile", "kasten", "pfeil", "pfad", "strich", "gruppe"]);
export const mitRahmen = (el: BrettLiegend) => !OHNE_RAHMEN.has(el.art);

/** The file a tile shows, with its ending, for the grey name above it; the file tiles of A2 to A4 add a row. */
export function dateiname(el: BrettLiegend): string | undefined {
  return el.art === "bild" ? el.pfad.split("/").at(-1) : undefined;
}

/** Extra screen-pixel lift for tiles with a `.kachel-datei` / title / `.lb-kopf` / `.brett-ausschnitt-quelle` above them (up to 36 px world height + 8 px gap vs. 8 px base lift, #2436, 3008, 3398). */
export function ueberDemNamen(el: BrettLiegend, k: number): number {
  return (
    el.art === "notiz" ||
    el.art === "pdf" ||
    el.art === "loesungsblatt" ||
    el.art === "gruppe" ||
    el.art === "ausschnitt" ||
    (el.art === "web" && Boolean(el.auszug || el.bild)) ||
    dateiname(el)
  )
    ? Math.max(0, 36 * k)
    : 0;
}

const LEISTE_H = 30;
// Up to 5 buttons (notiz with ziel: 5×24 + 4×4 + 2×2 + 2×1 = 142 px; half 71 px + 4 px air = 75 px).
const LEISTE_SEITE_H = 144;
const LEISTE_HALBE_B = 75;
export const LEISTE_ABSTAND = 8;
const LEISTE_LUFT = 4;

export type LeisteSeite = "oben" | "unten" | "rechts" | "links";

export interface LeisteLage {
  links?: number;
  oben: number;
  unterhalb: boolean;
  seite: LeisteSeite;
}

/** Keeps `.kachel-leiste` outside tile bounds and clear of floating top bars (`.wb-kopf`, `.wb-werkzeuge`, `.uebung-angaben`) and mask fade. */
export function leistePlatz({
  links,
  oben,
  kachelLinks,
  kachelRechts,
  kachelOben,
  kachelUnten,
  minOben,
  maxUnten,
  minLinks = 0,
  maxRechts = Infinity,
}: {
  links?: number;
  oben: number;
  kachelLinks?: number;
  kachelRechts?: number;
  kachelOben: number;
  kachelUnten: number;
  minOben: number;
  maxUnten: number;
  minLinks?: number;
  maxRechts?: number;
}): LeisteLage {
  // Keep horizontal bars (`oben`/`unten`) inside the visible viewport when a tile is partially clipped on the left or right.
  let x = links;
  if (
    x !== undefined &&
    kachelLinks !== undefined &&
    kachelRechts !== undefined &&
    Number.isFinite(maxRechts) &&
    kachelRechts > minLinks &&
    kachelLinks < maxRechts &&
    maxRechts - minLinks >= 2 * LEISTE_HALBE_B
  ) {
    x = Math.min(maxRechts - LEISTE_HALBE_B, Math.max(minLinks + LEISTE_HALBE_B, x));
  }
  const mitLinks = (lage: Omit<LeisteLage, "links">): LeisteLage => (x !== undefined ? { links: x, ...lage } : lage);

  if (oben - LEISTE_ABSTAND - LEISTE_H >= minOben) {
    return mitLinks({ oben, unterhalb: false, seite: "oben" });
  }
  const unten = kachelUnten + LEISTE_ABSTAND;
  if (unten >= minOben && unten + LEISTE_H <= maxUnten - LEISTE_LUFT) {
    return mitLinks({ oben: unten, unterhalb: true, seite: "unten" });
  }

  // Tall tiles or tiles near the top edge: place sideways outside the tile, never over tile content (3398).
  if (kachelLinks !== undefined && kachelRechts !== undefined) {
    const seiteOben = Math.min(Math.max(minOben, maxUnten - LEISTE_LUFT - LEISTE_SEITE_H), Math.max(minOben, kachelOben));
    const rechtsX = kachelRechts + LEISTE_ABSTAND;
    const linksX = kachelLinks - LEISTE_ABSTAND;
    if (kachelUnten > minOben) {
      if (rechtsX >= minLinks && rechtsX + LEISTE_H <= maxRechts - LEISTE_LUFT) {
        return { links: rechtsX, oben: seiteOben, unterhalb: false, seite: "rechts" };
      }
      if (linksX - LEISTE_H >= minLinks + LEISTE_LUFT && linksX <= maxRechts) {
        return { links: linksX, oben: seiteOben, unterhalb: false, seite: "links" };
      }
    }
    // Even if all four sides are tight against the viewport edges, stay strictly outside the tile on the side with the most room.
    const kandidaten: [number, LeisteLage][] = [
      [maxRechts - rechtsX, { links: rechtsX, oben: seiteOben, unterhalb: false, seite: "rechts" }],
      [linksX - minLinks, { links: linksX, oben: seiteOben, unterhalb: false, seite: "links" }],
      [maxUnten - unten, mitLinks({ oben: unten, unterhalb: true, seite: "unten" })],
      [oben - LEISTE_ABSTAND - minOben, mitLinks({ oben, unterhalb: false, seite: "oben" })],
    ];
    kandidaten.sort((a, b) => b[0] - a[0]);
    return kandidaten[0][1];
  }

  // Point anchor (e.g. connection midpoint without a tile box): keep reachable below top bars.
  if (kachelOben === kachelUnten) {
    return mitLinks({ oben: Math.max(minOben, kachelOben + LEISTE_LUFT), unterhalb: true, seite: "unten" });
  }
  return oben - minOben >= maxUnten - kachelUnten
    ? mitLinks({ oben, unterhalb: false, seite: "oben" })
    : mitLinks({ oben: unten, unterhalb: true, seite: "unten" });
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
  seite = unterhalb ? "unten" : "oben",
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
  entferne: () => void;
  zoome: () => void;
  faerbe: (f: Farbe | null) => void;
  bearbeite?: () => void;
  oeffneDatei?: () => void;
  art?: "Kachel" | "Verbindung";
  gesperrt?: boolean;
  children?: ReactNode;
}) {
  const [sprache] = useAppSprache();
  const [offen, setOffen] = useState(false);
  // An unknown color word draws as none (bretter.md), so it is marked as none.
  const jetzt = farbe(el.farbe) ? el.farbe : null;
  const halt = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const seiteKlasse = seite === "unten" ? " unterhalb" : seite === "rechts" ? " rechts" : seite === "links" ? " links" : "";
  const artLabel =
    art === "Verbindung"
      ? uebersetze(sprache, "Verbindung", "Connection")
      : uebersetze(sprache, "Kachel", "Tile");
  const farbeGruppeLabel =
    art === "Verbindung"
      ? uebersetze(sprache, "Farbe der Verbindung", "Connection color")
      : uebersetze(sprache, "Farbe der Kachel", "Tile color");
  return (
    <div className={`kachel-leiste${seiteKlasse}`} data-seite={seite} style={{ left: links, top: oben }} onPointerDown={halt} onDoubleClick={halt}>
      <div role="toolbar" aria-label={artLabel} className="kachel-leiste-knoepfe">
        <button
          type="button"
          aria-label={uebersetze(sprache, "Entfernen", "Remove")}
          title={uebersetze(sprache, "Entfernen", "Remove")}
          onClick={entferne}
          disabled={gesperrt}
        >
          <SymbolBild name="papierkorb" />
        </button>
        <button
          type="button"
          aria-label={uebersetze(sprache, "Farbe", "Color")}
          title={uebersetze(sprache, "Farbe", "Color")}
          aria-expanded={offen}
          disabled={gesperrt}
          onClick={() => setOffen((o) => !o)}
        >
          <span className={`kachel-farbpunkt${jetzt ? "" : " keine"}`} style={{ color: farbe(jetzt) }} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={uebersetze(sprache, "Auf die Kachel zoomen", "Zoom to tile")}
          title={uebersetze(sprache, "Auf die Kachel zoomen", "Zoom to tile")}
          onClick={zoome}
        >
          <SymbolBild name="vergroessern" />
        </button>
        {bearbeite && (
          <button
            type="button"
            aria-label={uebersetze(sprache, "Bearbeiten", "Edit")}
            title={uebersetze(sprache, "Bearbeiten", "Edit")}
            onClick={bearbeite}
          >
            <SymbolBild name="stift" />
          </button>
        )}
        {oeffneDatei && (
          <button
            type="button"
            aria-label={uebersetze(sprache, "Datei öffnen", "Open file")}
            title={uebersetze(sprache, "Datei öffnen", "Open file")}
            onClick={oeffneDatei}
          >
            <SymbolBild name="oeffnen" />
          </button>
        )}
        {children}
      </div>
      {offen && (
        <div className="kachel-farben" role="group" aria-label={farbeGruppeLabel}>
          {FARBWAHL.map(([f, name]) => {
            const label = uebersetze(sprache, name, FARBWAHL_EN[name] ?? name);
            return (
              <button
                key={name}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={f === jetzt}
                className={`kachel-farbpunkt${f ? "" : " keine"}`}
                style={{ color: farbe(f) }}
                onClick={() => {
                  setOffen(false);
                  faerbe(f);
                }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
