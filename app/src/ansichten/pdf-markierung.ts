// Pointing at a place on a PDF page (BUEHNE-9): find a text in the page's text layer and give
// the boxes to highlight, as fractions of the page so they hold at every zoom.
import type { Bereich } from "../../../typen/PdfBereich";

/** A run of text on the page and its box, in fractions of the page from the top left. */
export interface TextStueck extends Bereich {
  str: string;
  /** Where each character ends, as a share of the run's width; without it, by their count. */
  enden?: number[];
}

/** What pdf.js gives per text item (`getTextContent`), as far as the search needs it. */
export interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/** The page's viewport at scale 1: its size and the turn from PDF space onto the screen. */
export interface PdfSeitenmass {
  width: number;
  height: number;
  convertToViewportPoint(x: number, y: number): number[];
}

const STRICHE = new Set(["-", "\u00AD", "\u2010", "\u2011"]);

/** What the search compares: no whitespace, hyphens or case, as `buehne::ohne_umbruch` in the core. */
function zeichen(c: string): string {
  return /\s/.test(c) || STRICHE.has(c) ? "" : c.toLowerCase();
}

const UMLAUT: Record<string, string> = { a: "ä", o: "ö", u: "ü" };

/**
 * Joins an umlaut the PDF's text splits (`¨ a`, or `a` with U+0308) back into one character, as
 * `buehne::ohne_umbruch` does; the joined one keeps the vowel's `her`, so boxes stay on the glyph.
 */
function umlauteZusammen<T>(z: string[], her: T[]): [string[], T[]] {
  const zAus: string[] = [];
  const herAus: T[] = [];
  for (let i = 0; i < z.length; i++) {
    if (z[i] === "\u00A8" && UMLAUT[z[i + 1]]) {
      zAus.push(UMLAUT[z[++i]]);
      herAus.push(her[i]);
    } else if (UMLAUT[z[i]] && z[i + 1] === "\u0308") {
      zAus.push(UMLAUT[z[i]]);
      herAus.push(her[i++]);
    } else {
      zAus.push(z[i]);
      herAus.push(her[i]);
    }
  }
  return [zAus, herAus];
}

export function ohneUmbruch(text: string): string {
  const z = [...[...text].map(zeichen).join("")];
  return umlauteZusammen(z, z)[0].join("");
}

export function stueckeAus(items: PdfTextItem[], mass: PdfSeitenmass): TextStueck[] {
  return items.map((t) => {
    const [, , , , e, f] = t.transform;
    // shortcut: horizontal text only, a glyph from 0.2 below to 0.8 above the baseline; enough
    // for scripts and sheets, turned text would need the item's direction.
    const [x1, y1] = mass.convertToViewportPoint(e, f - 0.2 * t.height);
    const [x2, y2] = mass.convertToViewportPoint(e + t.width, f + 0.8 * t.height);
    const x = Math.min(x1, x2) / mass.width;
    const y = Math.min(y1, y2) / mass.height;
    return { str: t.str, x, y, b: Math.abs(x2 - x1) / mass.width, h: Math.abs(y2 - y1) / mass.height };
  });
}

/** Where each character of `str` ends as a share of its width, measured in the font family pdf.js names. */
export function enden(g: Pick<CanvasRenderingContext2D, "font" | "measureText">, str: string, familie: string): number[] | undefined {
  g.font = `100px ${familie}`;
  const ganz = g.measureText(str).width;
  if (!(ganz > 0)) return undefined;
  let bis = "";
  return [...str].map((c) => g.measureText((bis += c)).width / ganz);
}

/** Attaches a lazy, cached `enden` getter so character widths are measured only on demand. */
export function cacheEnden(stueck: TextStueck, berechne: () => number[] | undefined): TextStueck {
  let gemessen = false;
  let wert: number[] | undefined;
  return Object.defineProperty(stueck, "enden", {
    configurable: true,
    get() {
      if (!gemessen) {
        gemessen = true;
        wert = berechne();
      }
      return wert;
    },
  });
}

/** The boxes of the first place where `text` stands, one per text run it touches; `null` if not on the page. */
export function finde(stuecke: TextStueck[], text: string): Bereich[] | null {
  const gesucht = ohneUmbruch(text);
  if (!gesucht) return null;
  // Every compared character with the run and the position it came from.
  const alle: string[] = [];
  const roh: { stueck: number; pos: number; laenge: number }[] = [];
  stuecke.forEach((s, stueck) => {
    const z = [...s.str];
    z.forEach((c, pos) => {
      for (const k of zeichen(c)) {
        alle.push(k);
        roh.push({ stueck, pos, laenge: z.length });
      }
    });
  });
  const [z, her] = umlauteZusammen(alle, roh);
  const flach = z.join("");
  // `her` counts code points, `indexOf` UTF-16 units: compare on code points as well.
  const at = flach.indexOf(gesucht);
  if (at < 0) return null;
  const start = [...flach.slice(0, at)].length;
  const treffer = her.slice(start, start + [...gesucht].length);
  const boxen = new Map<number, { von: number; bis: number; laenge: number }>();
  for (const h of treffer) {
    const b = boxen.get(h.stueck);
    if (b) b.bis = h.pos;
    else boxen.set(h.stueck, { von: h.pos, bis: h.pos, laenge: h.laenge });
  }
  return [...boxen].map(([i, { von, bis, laenge }]) => {
    const s = stuecke[i];
    const e = von > 0 || bis < laenge - 1 ? s.enden : undefined;
    const links = von <= 0 ? 0 : (e?.[von - 1] ?? von / laenge);
    const rechts = bis >= laenge - 1 ? 1 : (e?.[bis] ?? (bis + 1) / laenge);
    return { x: s.x + s.b * links, y: s.y, b: s.b * (rechts - links), h: s.h };
  });
}
