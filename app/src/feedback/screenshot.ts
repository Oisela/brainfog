import { toSvg } from "html-to-image";
import { begrenzeBildMasse, freigebenCanvas } from "../bild/speicher";
import { FEEDBACK_UI, type Markierung } from "./markierung";

/**
 * Screenshot of the app window for a feedback, taken in the page (html-to-image, MIT): the DOM
 * is cloned into an SVG and drawn on a canvas. Tauri has no window capture of its own.
 *
 * Limits (docs/format/feedback.md): sandboxed applet frames cannot be read from the page, so
 * their area stays empty; web fonts are not embedded (the CSP forbids fetching them), so text
 * uses fallback fonts; hover and focus rings are not shown.
 */

/** Same limits as `lern_core::feedback`: wider or larger PNGs are refused there. */
export const BREITE_MAX = 1280;
export const BYTES_MAX = 400 * 1024;
/** Attribute that carries an element's scroll offset into the clone (removed right after). */
export const SCROLL_ATTR = "data-feedback-scroll";
const VERSUCHE = 4;
/** PNG ignores it. Text stays clean at this level, and a photo shrinks far better than as PNG. */
const JPG_WEBP_QUALITAET = 0.85;

export interface Bildschirm {
  /** PNG as data URL, for the preview and for drawing marks. */
  dataUrl: string;
  /** PNG pixels per CSS pixel. */
  skala: number;
  breite: number;
  hoehe: number;
  /** What the picture does not show, for `screenshot_hinweis`. */
  hinweis: string | null;
}

const RAHMEN = "iframe, object, embed";
const BILDER = "img, svg image";

function lokalesBild(src: string, doc: Document): boolean {
  if (src.startsWith("data:")) return true;
  if (!src) return false;
  try {
    const basis = new URL(doc.baseURI);
    const bild = new URL(src, basis);
    return bild.protocol !== "blob:" && bild.protocol === basis.protocol && bild.host === basis.host;
  } catch {
    return false;
  }
}

/** html-to-image calls this for every node; a skipped element takes its subtree with it. */
export function nimmMit(node: Node): boolean {
  if (!(node instanceof Element)) return true;
  if (node.hasAttribute(FEEDBACK_UI) || node.matches(RAHMEN)) return false;
  if (node instanceof HTMLImageElement) {
    return node.complete && node.naturalWidth > 0
      && lokalesBild(node.src, node.ownerDocument)
      && lokalesBild(node.currentSrc || node.src, node.ownerDocument);
  }
  if (node.matches("svg image")) {
    return lokalesBild(node.getAttribute("href") ?? node.getAttribute("xlink:href") ?? "", node.ownerDocument);
  }
  return true;
}

/** Scale so the PNG is sharp on HiDPI screens but never wider than `BREITE_MAX`. */
export function skalaFuer(cssBreite: number, pixelDichte: number): number {
  if (cssBreite <= 0) return 1;
  return Math.min(Math.max(pixelDichte, 1), BREITE_MAX / cssBreite);
}

/** Bytes behind a `data:…;base64,` URL, without decoding it. */
export function base64Bytes(dataUrl: string): number {
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const rest = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - rest;
}

export function ohnePrefix(dataUrl: string): string {
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

/** Notes every scrolled element, so the clone can be shifted the same way. Returns the undo. */
export function merkeScroll(wurzel: Element): () => void {
  const markiert: Element[] = [];
  for (const el of [wurzel, ...Array.from(wurzel.querySelectorAll("*"))]) {
    if (el.scrollTop > 0 || el.scrollLeft > 0) {
      el.setAttribute(SCROLL_ATTR, `${el.scrollLeft} ${el.scrollTop}`);
      markiert.push(el);
    }
  }
  return () => markiert.forEach((el) => el.removeAttribute(SCROLL_ATTR));
}

/**
 * A clone starts unscrolled (html-to-image copies styles, not scroll positions), so the main
 * area would show its top. Each child of a scrolled element is moved by the offset instead;
 * `translate` composes with an existing `transform`, and the container still clips.
 */
export function wendeScrollAn(svg: string): string {
  if (!svg.includes(SCROLL_ATTR)) return svg;
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (doc.getElementsByTagName("parsererror").length > 0) return svg;
  for (const el of Array.from(doc.querySelectorAll(`[${SCROLL_ATTR}]`))) {
    const [x, y] = (el.getAttribute(SCROLL_ATTR) ?? "").split(" ").map(Number);
    el.removeAttribute(SCROLL_ATTR);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    for (const kind of Array.from(el.children)) {
      const stil = kind.getAttribute("style") ?? "";
      kind.setAttribute("style", `${stil}${stil.trim().endsWith(";") || !stil.trim() ? "" : ";"}translate: ${-x}px ${-y}px;`);
    }
  }
  return new XMLSerializer().serializeToString(doc);
}

function svgText(dataUrl: string): string {
  return decodeURIComponent(dataUrl.slice(dataUrl.indexOf(",") + 1));
}

function svgUrl(text: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
}

export async function ladeBild(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = "sync";
  img.src = src;
  await img.decode();
  return img;
}

/**
 * Draws `bild` at `skala`, shrinking until it fits. By default a PNG within `BYTES_MAX`.
 * A browser that cannot write `typ` hands back a PNG instead; the core goes by the bytes.
 */
export function alsBild(
  bild: CanvasImageSource,
  breite: number,
  hoehe: number,
  skala: number,
  zeichne?: (ctx: CanvasRenderingContext2D, skala: number) => void,
  { typ = "image/png", bytes = BYTES_MAX }: { typ?: string; bytes?: number } = {},
): { dataUrl: string; skala: number } | null {
  if (!(breite > 0 && hoehe > 0 && skala > 0)) return null;
  for (let i = 0, s = skala; i < VERSUCHE; i++, s *= 0.75) {
    const zielBreite = Math.round(breite * s);
    const zielHoehe = Math.round(hoehe * s);
    const masse = begrenzeBildMasse(breite * s, hoehe * s);
    if (!masse) return null;
    const gekappt = masse.breite < zielBreite || masse.hoehe < zielHoehe;
    const effektiveSkala = gekappt ? masse.breite / breite : s;
    const canvas = document.createElement("canvas");
    canvas.width = masse.breite;
    canvas.height = masse.hoehe;
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(bild, 0, 0, canvas.width, canvas.height);
      zeichne?.(ctx, effektiveSkala);
      const dataUrl = canvas.toDataURL(typ, JPG_WEBP_QUALITAET);
      const groesse = base64Bytes(dataUrl);
      if (groesse > 0 && groesse <= bytes) return { dataUrl, skala: effektiveSkala };
    } finally {
      freigebenCanvas(canvas);
    }
  }
  return null;
}

/** Applet frames in view: the page cannot paint their contents (sandbox, no same origin). */
function sichtbareRahmen(doc: Document): number {
  return Array.from(doc.querySelectorAll(RAHMEN)).filter((f) => {
    const r = f.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
  }).length;
}

let bildschirmWarteschlange = Promise.resolve();

/** Feedback and recorder share the clone lock because both mark scroll offsets on the live DOM. */
export function nimmBildschirm(doc: Document = document): Promise<Bildschirm> {
  const aufnahme = bildschirmWarteschlange.then(() => erfasseBildschirm(doc));
  bildschirmWarteschlange = aufnahme.then(() => {}, () => {});
  return aufnahme;
}

async function erfasseBildschirm(doc: Document): Promise<Bildschirm> {
  // Let the browser paint the open dialog first; fallback after 100ms if WebKit throttles rAF when hidden.
  await Promise.race([
    new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))),
    new Promise<void>((resolve) => setTimeout(resolve, 100)),
  ]);

  const wurzel = doc.body;
  const breite = doc.documentElement.clientWidth || innerWidth;
  const hoehe = doc.documentElement.clientHeight || innerHeight;
  if (breite <= 0 || hoehe <= 0) throw new Error("Fenster ohne Größe (verborgen)");
  const hintergrund = getComputedStyle(wurzel).backgroundColor;
  const klonBild = async (filter: (node: Node) => boolean) => {
    const zurueck = merkeScroll(wurzel);
    let roh: string;
    try {
      roh = await toSvg(wurzel, {
        width: breite,
        height: hoehe,
        filter,
        // The app's CSP blocks fetching web fonts.
        skipFonts: true,
        imagePlaceholder: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        backgroundColor: hintergrund,
      });
    } finally {
      zurueck();
    }
    const bild = await ladeBild(svgUrl(wendeScrollAn(svgText(roh))));
    const png = alsBild(bild, breite, hoehe, skalaFuer(breite, devicePixelRatio || 1));
    if (!png) throw new Error("Screenshot zu groß");
    return png;
  };

  let ohneBilder = false;
  let png: { dataUrl: string; skala: number };
  try {
    png = await klonBild((node) => {
      const mit = nimmMit(node);
      if (!mit && node instanceof Element && node.matches(BILDER)) ohneBilder = true;
      return mit;
    });
  } catch {
    // WebKit can also reject the finished SVG, after toSvg has already succeeded.
    ohneBilder = true;
    png = await klonBild((node) => !(node instanceof Element && node.matches(`${BILDER}, canvas, video`)) && nimmMit(node));
  }
  const rahmen = sichtbareRahmen(doc);
  return {
    dataUrl: png.dataUrl,
    skala: png.skala,
    breite: Math.round(breite * png.skala),
    hoehe: Math.round(hoehe * png.skala),
    hinweis:
      [
        rahmen > 0 ? "Eingebettete PDF- und Applet-Flächen bleiben im Screenshot leer." : "",
        ohneBilder ? "Bilder der Seite fehlen im Screenshot." : "",
      ]
        .filter(Boolean)
        .join(" ") || null,
  };
}

/** The part of a 2D context the marks need, so drawing is testable without a canvas. */
export interface Zeichenflaeche {
  lineWidth: number;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  fillStyle: string | CanvasGradient | CanvasPattern;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  strokeRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  fill(): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
}

/** Marker colors are fixed on purpose: they must stand out on any theme, light or dark. */
const ROT = "#d92d20";
const WEISS = "#ffffff";

/**
 * Draws each mark as a frame with a numbered pin at its top left corner, in PNG pixels
 * (`skala` PNG pixels per CSS pixel). Pins stay inside the picture.
 */
export function zeichneMarkierungen(
  ctx: Zeichenflaeche,
  markierungen: readonly Markierung[],
  skala: number,
  bildBreite: number,
  bildHoehe: number,
): void {
  const r = Math.max(10, Math.round(11 * skala));
  for (const m of markierungen) {
    const x = m.rahmen.x * skala;
    const y = m.rahmen.y * skala;
    const b = m.rahmen.b * skala;
    const h = m.rahmen.h * skala;
    if (b > 0 && h > 0) {
      // White halo under the red line: visible on dark and light surfaces alike.
      ctx.strokeStyle = WEISS;
      ctx.lineWidth = Math.max(4, 4 * skala);
      ctx.strokeRect(x, y, b, h);
      ctx.strokeStyle = ROT;
      ctx.lineWidth = Math.max(2, 2 * skala);
      ctx.strokeRect(x, y, b, h);
    }
    const px = Math.min(Math.max(x, r), bildBreite - r);
    const py = Math.min(Math.max(y, r), bildHoehe - r);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, 2 * Math.PI);
    ctx.fillStyle = ROT;
    ctx.fill();
    ctx.strokeStyle = WEISS;
    ctx.lineWidth = Math.max(2, 2 * skala);
    ctx.stroke();
    ctx.fillStyle = WEISS;
    ctx.font = `bold ${Math.round(r * 1.1)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(m.nr), px, py + 1);
  }
}

/** The screenshot with the marks drawn in, again within the size limit; null if it does not fit. */
export async function markiertesBild(b: Bildschirm, markierungen: readonly Markierung[]): Promise<string | null> {
  const bild = await ladeBild(b.dataUrl);
  const cssBreite = b.breite / b.skala;
  const cssHoehe = b.hoehe / b.skala;
  const png = alsBild(bild, cssBreite, cssHoehe, b.skala, (ctx, s) =>
    zeichneMarkierungen(ctx, markierungen, s, ctx.canvas.width, ctx.canvas.height),
  );
  return png?.dataUrl ?? null;
}

/**
 * A key for the scene on screen: view, lesson step, window size and every scroll position.
 * Marks remember it; a picture only gets the marks of its own scene drawn in.
 */
export function lageSchluessel(
  kontext: { ansicht: string; lektion: string | null; schritt: string | null },
  doc: Document = document,
): string {
  const win = doc.defaultView;
  const scroll: string[] = [];
  Array.from(doc.body.querySelectorAll("*")).forEach((el, i) => {
    if (el.scrollTop > 0 || el.scrollLeft > 0) scroll.push(`${i}:${el.scrollLeft},${el.scrollTop}`);
  });
  return [
    kontext.ansicht,
    kontext.lektion ?? "",
    kontext.schritt ?? "",
    `${win?.innerWidth ?? 0}x${win?.innerHeight ?? 0}`,
    `${win?.scrollX ?? 0},${win?.scrollY ?? 0}`,
    scroll.join(";"),
  ].join("|");
}
