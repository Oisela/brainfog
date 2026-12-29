import { toCanvas } from "html-to-image";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { leseAppSprache, uebersetze, type AppSprache } from "../../einstellungen/appSprache";
import { BlattInhalt, leseLoesungStil, passeFormelnAn, type Loesungsblatt, type LoesungStil } from "./Loesungsblatt";
import { SCHRIFTEN } from "./loesungsblatt-schriften";

// The solution sheet as A4 pages for its PDF (0.8.21, A1b): laid out as the tile lays it out, in a
// page outside the window, drawn into pictures; the core puts them into the PDF beside the exercise
// sheet. So the PDF shows the formulas, colours and marks as on the screen.

/** A4 at 96 px per inch, as CSS lays it out; each page drawn at this many pixels per CSS pixel. */
export const A4_BREITE = 794;
export const A4_HOEHE = Math.round((A4_BREITE * 297) / 210);
const DICHTE = 2;
const JPEG_QUALITAET = 0.92;

/**
 * Where the pages end, in CSS pixels from the top of the sheet: as late as the page allows, but
 * between two blocks (a heading, a line), never through one; a block taller than a page is cut.
 * `oben` is the room the pages after the first leave free at the top.
 */
export function seitenUmbrueche(bloecke: { oben: number; unten: number }[], gesamt: number, seite: number, oben = 0): number[] {
  if (!(gesamt > 0) || !(seite > 0)) return [Math.max(0, gesamt)];
  const enden: number[] = [];
  let start = 0;
  while (true) {
    const schritt = enden.length ? seite - oben : seite;
    if (!(schritt > 0) || gesamt - start <= schritt) break;
    const platz = start + schritt;
    let ende = -Infinity;
    for (const b of bloecke) {
      if (b.unten <= platz && b.unten > start && b.unten > ende) ende = b.unten;
    }
    // Between two blocks; a block taller than a page is cut where the page ends.
    if (ende <= start) ende = platz;
    enden.push(ende);
    start = ende;
  }
  enden.push(gesamt);
  return enden;
}

/**
 * Renders one A4 page to a canvas, retrying once at `pixelRatio: 1` when WebKit/html-to-image
 * rejects the high-DPI SVG data URL (which rejects with a raw DOM `Event`).
 */
async function rendereSeite(el: HTMLElement, sprache: AppSprache = leseAppSprache()): Promise<HTMLCanvasElement> {
  const basis = { fontEmbedCSS: SCHRIFTEN, backgroundColor: "#ffffff", width: A4_BREITE, height: A4_HOEHE };
  try {
    return await toCanvas(el, { ...basis, pixelRatio: DICHTE });
  } catch {
    try {
      return await toCanvas(el, { ...basis, pixelRatio: 1 });
    } catch (e) {
      throw new Error(
        e instanceof Error && e.message
          ? uebersetze(sprache, `PDF-Seite konnte nicht gerendert werden: ${e.message}`, `Could not render PDF page: ${e.message}`)
          : uebersetze(sprache, "PDF-Seite konnte nicht gerendert werden.", "Could not render PDF page."),
      );
    }
  }
}

/** Clones only the blocks intersecting `[start, ende)` into one A4-sized page container. */
function baueSeitenBox(
  seite: HTMLElement,
  start: number,
  ende: number,
  masse: Map<Element, { oben: number; unten: number }>,
): HTMLElement {
  const box = seite.cloneNode(false) as HTMLElement;
  box.style.cssText = `position:relative;width:${A4_BREITE}px;height:${A4_HOEHE}px;overflow:hidden;box-sizing:border-box`;
  let erstesEl: HTMLElement | null = null;
  let erstesOben = start;
  const passt = (el: Element) => {
    const m = masse.get(el);
    return !!m && m.unten > start && m.oben < ende;
  };
  for (const kind of [...seite.children]) {
    if (masse.has(kind)) {
      if (!passt(kind)) continue;
      const klon = kind.cloneNode(true) as HTMLElement;
      if (!erstesEl) {
        erstesEl = klon;
        erstesOben = masse.get(kind)!.oben;
      }
      box.append(klon);
      continue;
    }
    const sichtbar = [...kind.children].filter(passt);
    if (sichtbar.length === 0) continue;
    const sec = kind.cloneNode(false) as HTMLElement;
    for (const k of sichtbar) {
      const klon = k.cloneNode(true) as HTMLElement;
      if (!erstesEl) {
        erstesEl = klon;
        erstesOben = masse.get(k)!.oben;
      }
      sec.append(klon);
    }
    box.append(sec);
  }
  if (erstesEl && erstesOben < start) {
    erstesEl.style.marginTop = `${erstesOben - start}px`;
  }
  return box;
}

function canvasAlsJpeg(bild: HTMLCanvasElement, sprache: AppSprache = leseAppSprache()): string {
  const zielB = A4_BREITE * DICHTE;
  const zielH = A4_HOEHE * DICHTE;
  if (bild.width === zielB && bild.height === zielH) {
    return bild.toDataURL("image/jpeg", JPEG_QUALITAET).replace(/^data:image\/jpeg;base64,/, "");
  }
  const leinwand = document.createElement("canvas");
  leinwand.width = zielB;
  leinwand.height = zielH;
  const ctx = leinwand.getContext("2d");
  if (!ctx) {
    throw new Error(
      uebersetze(
        sprache,
        "PDF-Seite konnte nicht gerendert werden: Canvas-Kontext nicht verfügbar.",
        "Could not render PDF page: canvas context unavailable.",
      ),
    );
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, zielB, zielH);
  ctx.drawImage(bild, 0, 0, bild.width, bild.height, 0, 0, zielB, zielH);
  return leinwand.toDataURL("image/jpeg", JPEG_QUALITAET).replace(/^data:image\/jpeg;base64,/, "");
}

/** The sheet's A4 pages as JPEG, base64 without the `data:` prefix. */
export async function seitenAlsJpeg(
  blatt: Loesungsblatt,
  stil: LoesungStil = leseLoesungStil(),
  sprache: AppSprache = leseAppSprache(),
): Promise<string[]> {
  const huelle = document.createElement("div");
  // Laid out but not seen: outside the window, not hidden (a hidden page has no layout).
  huelle.style.cssText = `position:fixed;left:-${A4_BREITE * 3}px;top:0;width:${A4_BREITE}px`;
  const seite = document.createElement("div");
  seite.className = "brett-el brett-loesungsblatt lb-druck";
  seite.dataset.loesungStil = stil;
  // Print export stays on light paper in dark mode; leave light mode untouched so custom accent/ground survive (#2957).
  if (document.documentElement.dataset.theme === "dunkel") seite.dataset.theme = "hell";
  seite.style.cssText = `position:relative;width:${A4_BREITE}px;min-height:${A4_HOEHE}px`;
  huelle.append(seite);
  document.body.append(huelle);
  const root = createRoot(seite);
  try {
    flushSync(() => root.render(<BlattInhalt blatt={blatt} oeffne={() => {}} druck />));
    await document.fonts?.ready;
    passeFormelnAn(seite);
    const oben = seite.getBoundingClientRect().top;
    const masse = new Map<Element, { oben: number; unten: number }>();
    const bloecke = [...seite.querySelectorAll<HTMLElement>(".lb-titel, .lb-ueberschrift, .lb-zeile")].map((e) => {
      const r = e.getBoundingClientRect();
      const m = { oben: r.top - oben, unten: r.bottom - oben };
      masse.set(e, m);
      return m;
    });
    const gesamt = Math.max(seite.scrollHeight, A4_HOEHE);
    const rand = parseFloat(getComputedStyle(seite).paddingTop) || 0;
    const enden = seitenUmbrueche(bloecke, gesamt, A4_HOEHE, rand);
    if (enden.length <= 1) {
      const bild = await rendereSeite(seite, sprache);
      return [canvasAlsJpeg(bild, sprache)];
    }
    const seiten: string[] = [];
    let start = 0;
    for (const ende of enden) {
      const box = baueSeitenBox(seite, start, ende, masse);
      huelle.append(box);
      try {
        const bild = await rendereSeite(box, sprache);
        seiten.push(canvasAlsJpeg(bild, sprache));
      } finally {
        box.remove();
      }
      start = ende;
    }
    return seiten;
  } finally {
    root.unmount();
    huelle.remove();
  }
}
