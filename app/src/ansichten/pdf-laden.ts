// pdf.js behind a small interface. It is loaded on first use, because it is large and most
// sessions never open a PDF. The legacy build also runs on the older WebKitGTK of Linux.
import "pdfjs-dist/web/pdf_viewer.css";
import type { Bereich } from "../../../typen/PdfBereich";
import { cacheEnden, enden, stueckeAus, type TextStueck } from "./pdf-markierung";

export type PdfWerkzeug = "aus" | "marker" | "stift";

export interface PdfGezeichnet {
  seite: number;
  werkzeug: "marker" | "stift";
}

export interface PdfDokument {
  seiten: number;
  /**
   * Draws a page into the canvas, `breite` CSS pixels wide. With `bereich` (shares of the page) the
   * canvas holds only that cut-out of the page at this scale. A new call replaces the running one.
   */
  zeichne(seite: number, canvas: HTMLCanvasElement, breite: number, bereich?: Bereich, aussenSkala?: number): Promise<void>;
  /**
   * Renders a cut-out of a page onto a dedicated canvas without cancelling the foreground page
   * renderer (`laufend`) or touching text/editor layers.
   */
  zeichneAusschnitt?(seite: number, canvas: HTMLCanvasElement, breite: number, bereich: Bereich, aussenSkala?: number): Promise<void>;
  /** The text runs of a page with their boxes, for pointing at a text (BUEHNE-9). */
  stuecke(seite: number): Promise<TextStueck[]>;
  /** Switches the annotation tool (highlight, ink, or off). */
  werkzeug?(w: PdfWerkzeug): void;
  /** Sets the active highlight color used by the Textmarker tool (hex). */
  markerFarbe?(farbe: string): void;
  /** Highlights the current DOM text selection in `farbe` (hex) and returns to the previous tool. */
  markiereAuswahl?(farbe: string): Promise<void>;
  /**
   * Returns updated PDF bytes only if annotations changed; otherwise null. `gezeichnet` names each
   * page and tool with annotations not reported by an earlier call, for the log. Whoever could not
   * write the bytes calls `gescheitert`: the next call then returns and reports them again.
   */
  speichere?(): Promise<{ daten: Uint8Array; gezeichnet: PdfGezeichnet[]; gescheitert: () => void } | null>;
  /** Tears down editing layers of a page whose canvas was cleared. */
  seiteEntfernen?(seite: number): void;
  /** The PDF's own table of contents (its outline), empty without one. */
  gliederung?(): Promise<Gliederung[]>;
  /** Internal link annotations of a page (0.8.9, A3, point 17), in shares of the page. */
  links?(seite: number): Promise<PdfLink[]>;
  /**
   * His annotations of this opening laid onto `daten`, a newer version of the file someone else
   * saved meanwhile (0.7, C2): the bytes to save instead.
   */
  legeAuf?(daten: ArrayBuffer): Promise<Uint8Array>;
  /** Pre-renders a neighbor page offscreen into the document's page bitmap cache. */
  vorrendern?(seite: number, breite: number, aussenSkala?: number): Promise<void>;
  /** Marks currently visible/viewport pages as protected from LRU bitmap-cache eviction (#2638). */
  schuetzeSeiten?(seiten: Iterable<number>): void;
  /** Cancels any running foreground or background page render tasks. */
  abbrechen?(): void;
  /** Fires when annotations become modified (stroke/highlight added or changed). */
  beiAenderung?(fn: () => void): () => void;
  schliesse(): void;
}

/** An entry of the outline; `seite` is `null` where it leads nowhere in the file (a web link, a broken destination). */
export interface Gliederung {
  titel: string;
  seite: number | null;
  unter: Gliederung[];
}

/** An internal link on a PDF page: its box in shares of the page and the 1-based page it jumps to. */
export interface PdfLink {
  bereich: Bereich;
  seite: number;
}

type Umriss = { title: string; dest: string | unknown[] | null; items: Umriss[] };

/** What resolving a PDF destination needs of a pdf.js document. */
interface MitZiel {
  getDestination(name: string): Promise<unknown[] | null>;
  getPageIndex(ref: never): Promise<number>;
}

/** What `gliederungAus` needs of a pdf.js document. */
interface MitGliederung extends MitZiel {
  getOutline(): Promise<Umriss[] | null>;
}

interface LinkAnnot {
  subtype?: string;
  dest?: string | unknown[] | null;
  rect?: number[];
}

interface MitLinks {
  getAnnotations(): Promise<LinkAnnot[]>;
  getViewport(opts: { scale: number }): {
    width: number;
    height: number;
    convertToViewportRectangle(rect: number[]): number[];
  };
}

async function zielSeite(dok: MitZiel, dest: string | unknown[] | null | undefined): Promise<number | null> {
  if (!dest) return null;
  const ziel = typeof dest === "string" ? await dok.getDestination(dest) : dest;
  const ref = ziel?.[0];
  if (ref === undefined || ref === null) return null;
  // A destination names its page by reference, rarely by index.
  return (typeof ref === "number" ? ref : await dok.getPageIndex(ref as never)) + 1;
}

/** The outline of a document with the page of each entry (0.6, T2, F45). */
export async function gliederungAus(dok: MitGliederung): Promise<Gliederung[]> {
  const baue = (eintraege: Umriss[]): Promise<Gliederung[]> =>
    Promise.all(eintraege.map(async (e) => ({ titel: e.title, seite: await zielSeite(dok, e.dest).catch(() => null), unter: await baue(e.items) })));
  return baue((await dok.getOutline()) ?? []);
}

/** Internal link annotations of a page, skipping external URLs and broken destinations (0.8.9, A3). */
export async function linksAus(dok: MitZiel & { numPages: number }, page: MitLinks): Promise<PdfLink[]> {
  const annots = await page.getAnnotations();
  const basis = page.getViewport({ scale: 1 });
  if (!(basis.width > 0 && basis.height > 0)) return [];
  const in01 = (n: number) => Math.min(1, Math.max(0, n));
  const out: PdfLink[] = [];
  for (const a of annots) {
    if (a.subtype !== "Link" || !a.dest || !a.rect || a.rect.length < 4) continue;
    const seite = await zielSeite(dok, a.dest).catch(() => null);
    if (seite === null || seite < 1 || seite > dok.numPages) continue;
    const [x1, y1, x2, y2] = basis.convertToViewportRectangle(a.rect);
    const x = in01(Math.min(x1, x2) / basis.width);
    const y = in01(Math.min(y1, y2) / basis.height);
    const b = Math.min(1 - x, Math.abs(x2 - x1) / basis.width);
    const h = Math.min(1 - y, Math.abs(y2 - y1) / basis.height);
    if (b > 0 && h > 0) out.push({ seite, bereich: { x, y, b, h } });
  }
  return out;
}

/** Sharper on HiDPI screens, but no huge canvases for a page that fills the window. */
const MAX_DICHTE = 2;
/** Raised pixel density cap when an embedded page is scaled up by whiteboard camera zoom (#2600). */
const MAX_ZOOM_DICHTE = 3;
/** Cut-outs only allocate pixels for `bereich`, so supersample for HiDPI screens & board zoom. */
const AUSSCHNITT_MIN_DICHTE = 2;
const AUSSCHNITT_MAX_DICHTE = 3;
/** Raised pixel density cap for cut-outs scaled up by whiteboard camera zoom (Karte 3445). */
const AUSSCHNITT_ZOOM_MAX_DICHTE = 6;
/** Cap backing canvas edges within GPU texture limits on WebKitGTK/Chromium. */
const MAX_KANTE = 4096;

/** Pixel density for `zeichne`: accounts for HiDPI screens and external board zoom (`aussenSkala`). */
export function pdfRenderDichte(dpr: number, ausschnitt: boolean, aussenSkala = 1): number {
  const basis = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const skala = Number.isFinite(aussenSkala) && aussenSkala > 1 ? aussenSkala : 1;
  if (ausschnitt) {
    return Math.min(
      Math.max(basis * 1.5, AUSSCHNITT_MIN_DICHTE) * skala,
      skala > 1 ? AUSSCHNITT_ZOOM_MAX_DICHTE : AUSSCHNITT_MAX_DICHTE,
    );
  }
  return Math.min(basis * skala, skala > 1 ? MAX_ZOOM_DICHTE : MAX_DICHTE);
}

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

/**
 * True when the JS engine supports all ES/Web APIs required by pdfjs-dist's modern build
 * (WebView2/Chromium/Firefox), avoiding legacy polyfill overhead; falls back to legacy on older WebKitGTK.
 */
export function unterstuetztModernesPdfJs(): boolean {
  return (
    typeof (Promise as unknown as { withResolvers?: unknown }).withResolvers === "function" &&
    typeof (Promise as unknown as { try?: unknown }).try === "function" &&
    typeof (Map.prototype as unknown as { getOrInsertComputed?: unknown }).getOrInsertComputed === "function" &&
    typeof (Uint8Array as unknown as { fromBase64?: unknown }).fromBase64 === "function" &&
    typeof (Uint8Array.prototype as unknown as { toBase64?: unknown }).toBase64 === "function" &&
    typeof (Math as unknown as { sumPrecise?: unknown }).sumPrecise === "function" &&
    typeof OffscreenCanvas !== "undefined"
  );
}

let pdfJsBereit: Promise<PdfJs> | null = null;

function ladePdfJsMitWorker(): Promise<PdfJs> {
  if (!pdfJsBereit) {
    pdfJsBereit = (async () => {
      const modern = unterstuetztModernesPdfJs();
      const [pdfjs, worker] = modern
        ? await Promise.all([
            import("pdfjs-dist"),
            import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
          ])
        : await Promise.all([
            import("pdfjs-dist/legacy/build/pdf.mjs"),
            import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
          ]);
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs as unknown as PdfJs;
    })().catch((e) => {
      pdfJsBereit = null;
      throw e;
    });
  }
  return pdfJsBereit;
}

function ereignisBus() {
  const hoerer = new Map<string, Set<(daten: unknown) => void>>();
  return {
    on(name: string, fn: (daten: unknown) => void, opts?: { signal?: AbortSignal }) {
      let menge = hoerer.get(name);
      if (!menge) hoerer.set(name, (menge = new Set()));
      menge.add(fn);
      opts?.signal?.addEventListener("abort", () => menge.delete(fn), { once: true });
    },
    off(name: string, fn: (daten: unknown) => void) {
      hoerer.get(name)?.delete(fn);
    },
    dispatch(name: string, daten?: unknown) {
      for (const fn of [...(hoerer.get(name) ?? [])]) fn(daten);
    },
  };
}

async function oeffne(daten: ArrayBuffer) {
  const pdfjs = await ladePdfJsMitWorker();
  const pfad = import.meta.env.DEV ? "/node_modules/pdfjs-dist/wasm/" : "/pdfjs-wasm/";
  const aufgabe = pdfjs.getDocument({
    data: new Uint8Array(daten),
    // The worker fetches the image decoders itself; see `pdfWasm` in vite.config.ts.
    useWorkerFetch: true,
    wasmUrl: new URL(pfad, window.location.href).href,
  });
  return { pdfjs, aufgabe };
}

/** The text of every page. A scan has none: its pages come back empty. `label`: the printed page (`/PageLabels`, LZ1). */
export async function pdfTexte(daten: ArrayBuffer): Promise<{ seite: number; text: string; label?: string }[]> {
  const { aufgabe } = await oeffne(daten);
  try {
    const dokument = await aufgabe.promise;
    const labels = await dokument.getPageLabels().catch(() => null);
    const seiten: { seite: number; text: string; label?: string }[] = [];
    for (let seite = 1; seite <= dokument.numPages; seite++) {
      const page = await dokument.getPage(seite);
      const inhalt = await page.getTextContent();
      const text = inhalt.items.map((t) => ("str" in t ? t.str + (t.hasEOL ? "\n" : " ") : "")).join("");
      const label = labels?.[seite - 1];
      seiten.push(label ? { seite, text, label } : { seite, text });
    }
    return seiten;
  } finally {
    void aufgabe.destroy();
  }
}

export interface PdfDateiMeta {
  mtimeMs: number;
  groesse: number;
}

export interface PdfGecachtErgebnis {
  dokument: PdfDokument;
  stand: string;
  cacheHit: boolean;
}

interface GecachteSeite {
  seite: number;
  canvas: HTMLCanvasElement;
  cssBreite: number;
}

type PdfAufgabe = Awaited<ReturnType<typeof oeffne>>["aufgabe"];
type PdfJsDokument = Awaited<PdfAufgabe["promise"]>;

interface CacheEintrag {
  schluessel: string;
  stempel: string;
  pdfjs: PdfJs;
  aufgabe: PdfAufgabe;
  dokument: PdfJsDokument;
  stand: string;
  seitenCache: Map<string, GecachteSeite>;
  aenderungHoerer: Set<() => void>;
  geaendert: boolean;
  aktiv: number;
  veraltet: boolean;
}

/** Keep up to 6 parsed PDFDocumentProxy instances in RAM across tab/file switches (#2579). */
const MAX_CACHE_DOKUMENTE = 6;
/** Keep up to 14 rendered full-page bitmaps per cached document around the viewport (#2579, #2638). */
export const MAX_SEITEN_CACHE = 14;

/** True for expected pdf.js / DOM cancellation errors when a superseded page render is aborted (#2638). */
export function istAbbruchFehler(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const name = (e as { name?: unknown }).name;
  return (
    name === "RenderingCancelledException" ||
    name === "AbortException" ||
    name === "AbortError"
  );
}

interface LaufendeLadung {
  stempel: string;
  wartende: number;
  promise: Promise<CacheEintrag>;
}

const dokCache = new Map<string, CacheEintrag>();
const laufendeLadungen = new Map<string, LaufendeLadung>();

const stempelVon = (m: PdfDateiMeta) => `${m.mtimeMs}:${m.groesse}`;

function leereSeitenCache(cache: Map<string, GecachteSeite>) {
  for (const s of cache.values()) s.canvas.width = s.canvas.height = 0;
  cache.clear();
}

function zerstoereEintrag(eintrag: CacheEintrag) {
  eintrag.aenderungHoerer.clear();
  leereSeitenCache(eintrag.seitenCache);
  void eintrag.aufgabe.destroy();
}

function gebeFrei(eintrag: CacheEintrag) {
  eintrag.aktiv = Math.max(0, eintrag.aktiv - 1);
  if (eintrag.veraltet && eintrag.aktiv === 0) {
    zerstoereEintrag(eintrag);
  }
}

function verwerfeEintrag(eintrag: CacheEintrag) {
  if (dokCache.get(eintrag.schluessel) === eintrag) dokCache.delete(eintrag.schluessel);
  eintrag.veraltet = true;
  if (eintrag.aktiv === 0) zerstoereEintrag(eintrag);
}

function verdraengeUeberschuss(max: number) {
  while (dokCache.size > max) {
    let opfer: CacheEintrag | undefined;
    for (const e of dokCache.values()) {
      if (e.aktiv === 0) {
        opfer = e;
        break;
      }
    }
    if (!opfer) opfer = dokCache.values().next().value;
    if (!opfer) break;
    verwerfeEintrag(opfer);
  }
}

function erstelleCacheEintrag(
  schluessel: string,
  stempel: string,
  pdfjs: PdfJs,
  aufgabe: PdfAufgabe,
  dokument: PdfJsDokument,
  stand: string,
): CacheEintrag {
  const eintrag: CacheEintrag = {
    schluessel,
    stempel,
    pdfjs,
    aufgabe,
    dokument,
    stand,
    seitenCache: new Map(),
    aenderungHoerer: new Set(),
    geaendert: false,
    aktiv: 1,
    veraltet: false,
  };
  // pdf.js types initialize these hooks as `null` instead of `(() => void) | null`.
  const ablage = dokument.annotationStorage as unknown as {
    onSetModified: (() => void) | null;
    onResetModified: (() => void) | null;
  };
  if (ablage) {
    ablage.onSetModified = () => {
      eintrag.geaendert = true;
      for (const fn of [...eintrag.aenderungHoerer]) fn();
    };
    ablage.onResetModified = () => {
      eintrag.geaendert = false;
    };
  }
  return eintrag;
}

/** Hands out a cached document once more and makes it the youngest of the cache. */
function nimmTreffer(treffer: CacheEintrag): PdfGecachtErgebnis {
  dokCache.delete(treffer.schluessel);
  dokCache.set(treffer.schluessel, treffer);
  treffer.aktiv++;
  return {
    dokument: baueDokumentHandle(treffer, () => gebeFrei(treffer)),
    stand: treffer.stand,
    cacheHit: true,
  };
}

/**
 * The cached document at once, before anyone looked at the file (3051); `null` when it is not in RAM.
 * `frisch` says afterwards whether the file on disk is still the one that was read.
 */
export function pdfSofort(schluessel: string, meta: () => Promise<PdfDateiMeta>): (PdfGecachtErgebnis & { frisch: Promise<boolean> }) | null {
  const treffer = dokCache.get(schluessel);
  if (!treffer || treffer.veraltet) return null;
  const frisch = meta().then(
    (m) => stempelVon(m) === treffer.stempel,
    () => false,
  );
  return { ...nimmTreffer(treffer), frisch };
}

/**
 * Opens a PDF through the in-memory LRU document cache, validated against file `mtimeMs` and size.
 * On cache hit or matching in-flight load, skips IPC byte transfer and pdf.js parsing (#2579).
 */
export async function oeffnePdfGecacht(opts: {
  schluessel: string;
  meta: () => Promise<PdfDateiMeta>;
  lesen: () => Promise<ArrayBuffer>;
  version?: (daten: ArrayBuffer) => Promise<string>;
  maxEintraege?: number;
}): Promise<PdfGecachtErgebnis> {
  const stempel = stempelVon(await opts.meta());
  const treffer = dokCache.get(opts.schluessel);
  if (treffer && !treffer.veraltet && treffer.stempel === stempel) {
    return nimmTreffer(treffer);
  }
  if (treffer) verwerfeEintrag(treffer);

  const laufend = laufendeLadungen.get(opts.schluessel);
  if (laufend && laufend.stempel === stempel) {
    laufend.wartende++;
    const eintrag = await laufend.promise;
    if (!eintrag.veraltet && dokCache.get(opts.schluessel) === eintrag) {
      dokCache.delete(eintrag.schluessel);
      dokCache.set(eintrag.schluessel, eintrag);
    }
    return {
      dokument: baueDokumentHandle(eintrag, () => gebeFrei(eintrag)),
      stand: eintrag.stand,
      cacheHit: true,
    };
  }

  const lauf: LaufendeLadung = { stempel, wartende: 1, promise: null! };
  laufendeLadungen.set(opts.schluessel, lauf);
  lauf.promise = (async () => {
    try {
      const daten = await opts.lesen();
      // WebCrypto copies the bytes before pdf.js transfers them to the worker.
      const standPromise = opts.version ? opts.version(daten) : Promise.resolve("");
      void standPromise.catch(() => {});
      const { pdfjs, aufgabe } = await oeffne(daten);
      try {
        const [dokument, stand] = await Promise.all([aufgabe.promise, standPromise]);
        const eintrag = erstelleCacheEintrag(opts.schluessel, stempel, pdfjs, aufgabe, dokument, stand);
        // Reserve all waiting callers synchronously before inserting into dokCache so same-tick invalidation cannot destroy it.
        eintrag.aktiv = lauf.wartende;
        if (laufendeLadungen.get(opts.schluessel) === lauf) {
          const alt = dokCache.get(opts.schluessel);
          if (alt) verwerfeEintrag(alt);
          dokCache.set(opts.schluessel, eintrag);
          verdraengeUeberschuss(opts.maxEintraege ?? MAX_CACHE_DOKUMENTE);
        } else {
          eintrag.veraltet = true;
        }
        return eintrag;
      } catch (e) {
        void aufgabe.destroy();
        throw e;
      }
    } finally {
      if (laufendeLadungen.get(opts.schluessel) === lauf) {
        laufendeLadungen.delete(opts.schluessel);
      }
    }
  })();

  const eintrag = await lauf.promise;

  return {
    dokument: baueDokumentHandle(eintrag, () => gebeFrei(eintrag)),
    stand: eintrag.stand,
    cacheHit: false,
  };
}

/** Invalidates one cached PDF document (e.g. after saving annotations). */
export function pdfCacheUngueltig(schluessel?: string): void {
  if (!schluessel) return;
  laufendeLadungen.delete(schluessel);
  const eintrag = dokCache.get(schluessel);
  if (eintrag) verwerfeEintrag(eintrag);
}

/** Evicts and destroys all idle cached PDF documents (primarily for tests). */
export function leerePdfCache(): void {
  laufendeLadungen.clear();
  for (const eintrag of [...dokCache.values()]) verwerfeEintrag(eintrag);
}

function seitenCacheSchluessel(seite: number, breite: number, dichte: number): string {
  return `${seite}@${Math.round(breite * 10)}@${Math.round(dichte * 100)}`;
}

function speichereSeiteImCache(
  cache: Map<string, GecachteSeite>,
  schluessel: string,
  seite: number,
  quelle: HTMLCanvasElement,
  cssBreite: number,
  kopieren: boolean,
  geschuetzt?: ReadonlySet<number>,
) {
  let bild = quelle;
  if (kopieren) {
    if (typeof document === "undefined" || quelle.width <= 0 || quelle.height <= 0) return;
    const kopie = document.createElement("canvas");
    const ctx = kopie.getContext("2d");
    if (!ctx) return;
    kopie.width = quelle.width;
    kopie.height = quelle.height;
    ctx.drawImage(quelle, 0, 0);
    bild = kopie;
  }
  const alt = cache.get(schluessel);
  if (alt && alt.canvas !== bild) {
    alt.canvas.width = 0;
    alt.canvas.height = 0;
  }
  cache.delete(schluessel);
  cache.set(schluessel, { seite, canvas: bild, cssBreite });
  while (cache.size > MAX_SEITEN_CACHE) {
    let opfer: string | undefined;
    for (const [k, s] of cache) {
      if (k !== schluessel && !geschuetzt?.has(s.seite)) {
        opfer = k;
        break;
      }
    }
    if (opfer === undefined) {
      for (const k of cache.keys()) {
        if (k !== schluessel) {
          opfer = k;
          break;
        }
      }
    }
    if (opfer === undefined) break;
    const weg = cache.get(opfer);
    if (weg) {
      weg.canvas.width = 0;
      weg.canvas.height = 0;
    }
    cache.delete(opfer);
  }
}

export async function ladePdf(daten: ArrayBuffer): Promise<PdfDokument> {
  const { pdfjs, aufgabe } = await oeffne(daten);
  const dokument = await aufgabe.promise;
  const eintrag = erstelleCacheEintrag("", "", pdfjs, aufgabe, dokument, "");
  return baueDokumentHandle(eintrag, () => zerstoereEintrag(eintrag));
}

interface TextAuswahlEintrag {
  textDiv: HTMLDivElement;
  ende: HTMLDivElement;
  ueberspringeEndeVerschiebung: boolean;
  aktiv: boolean;
  vorherRange: Range | null;
}

const textAuswahlEintraege = new Set<TextAuswahlEintrag>();
let textAuswahlGlobalAbbruch: AbortController | null = null;
let textAuswahlZeigerUnten = false;

function istFirefoxOderModernesChromium(): boolean {
  if (typeof navigator === "undefined") return false;
  if (/\bFirefox\//.test(navigator.userAgent)) return true;
  const uaDaten = (navigator as Navigator & { userAgentData?: { brands?: readonly { brand: string; version: string }[] } }).userAgentData;
  const version =
    uaDaten?.brands?.find(({ brand }) => brand === "Chromium")?.version ??
    /\bChrome\/(\d+)\b/.exec(navigator.userAgent)?.[1];
  return !!version && Number.parseInt(version, 10) >= 148;
}

function textAuswahlZurueck(eintrag: TextAuswahlEintrag) {
  if (!eintrag.aktiv && eintrag.vorherRange === null && eintrag.textDiv.lastChild === eintrag.ende) return;
  const { textDiv, ende } = eintrag;
  if (ende.parentNode !== textDiv || textDiv.lastChild !== ende) textDiv.append(ende);
  ende.style.width = "";
  ende.style.height = "";
  ende.style.userSelect = "";
  textDiv.classList.remove("selecting");
  eintrag.vorherRange = null;
  eintrag.aktiv = false;
}

function alleTextAuswahlenZurueck() {
  for (const eintrag of textAuswahlEintraege) {
    if (eintrag.aktiv || eintrag.vorherRange !== null) textAuswahlZurueck(eintrag);
  }
}

function starteTextAuswahlKoordinator() {
  if (textAuswahlGlobalAbbruch) return;
  const abbruch = new AbortController();
  const { signal } = abbruch;
  textAuswahlGlobalAbbruch = abbruch;

  document.addEventListener("pointerdown", () => { textAuswahlZeigerUnten = true; }, { signal });
  document.addEventListener("pointerup", () => {
    textAuswahlZeigerUnten = false;
    alleTextAuswahlenZurueck();
  }, { signal });
  window.addEventListener("blur", () => {
    textAuswahlZeigerUnten = false;
    alleTextAuswahlenZurueck();
  }, { signal });
  document.addEventListener("keyup", () => {
    if (!textAuswahlZeigerUnten) alleTextAuswahlenZurueck();
  }, { signal });
  document.addEventListener("selectionchange", () => {
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0) {
      alleTextAuswahlenZurueck();
      return;
    }
    for (const eintrag of textAuswahlEintraege) {
      const { textDiv, ende } = eintrag;
      let aktiv = false;
      for (let i = 0; i < sel.rangeCount; i++) {
        const r = sel.getRangeAt(i);
        if (typeof r.intersectsNode === "function" ? r.intersectsNode(textDiv) : textDiv.contains(r.commonAncestorContainer)) {
          aktiv = true;
          break;
        }
      }
      if (!aktiv) {
        if (eintrag.aktiv || eintrag.vorherRange !== null) textAuswahlZurueck(eintrag);
        continue;
      }
      eintrag.aktiv = true;
      textDiv.classList.add("selecting");
      if (eintrag.ueberspringeEndeVerschiebung) continue;
      const range = sel.getRangeAt(0);
      let startGeaendert = false;
      if (eintrag.vorherRange !== null) {
        try {
          startGeaendert =
            range.compareBoundaryPoints(Range.END_TO_END, eintrag.vorherRange) === 0 ||
            range.compareBoundaryPoints(Range.START_TO_END, eintrag.vorherRange) === 0;
        } catch {
          startGeaendert = false;
        }
      }
      let anker: Node | null = startGeaendert ? range.startContainer : range.endContainer;
      if (anker.nodeType === Node.TEXT_NODE) anker = anker.parentNode;
      if (anker instanceof Element && anker.classList.contains("highlight")) anker = anker.parentNode;
      if (anker instanceof Element && anker !== ende && anker.parentElement?.closest(".textLayer") === textDiv) {
        ende.style.width = textDiv.style.width;
        ende.style.height = textDiv.style.height;
        ende.style.userSelect = "text";
        anker.parentElement.insertBefore(ende, startGeaendert ? anker : anker.nextSibling);
      }
      eintrag.vorherRange = range.cloneRange();
    }
  }, { signal });
}

/**
 * Mirrors pdf.js's TextLayerBuilder selection handling through one shared global coordinator
 * so dragging across whitespace never snaps to start/end without per-page listener fan-out (#2409).
 */
function bindeTextAuswahl(textDiv: HTMLDivElement, ende: HTMLDivElement): AbortController {
  const abbruch = new AbortController();
  const eintrag: TextAuswahlEintrag = {
    textDiv,
    ende,
    ueberspringeEndeVerschiebung: istFirefoxOderModernesChromium(),
    aktiv: false,
    vorherRange: null,
  };
  textAuswahlEintraege.add(eintrag);
  starteTextAuswahlKoordinator();
  textDiv.addEventListener("mousedown", () => {
    eintrag.aktiv = true;
    textDiv.classList.add("selecting");
  }, { signal: abbruch.signal });
  abbruch.signal.addEventListener("abort", () => {
    textAuswahlEintraege.delete(eintrag);
    if (textAuswahlEintraege.size === 0 && textAuswahlGlobalAbbruch) {
      textAuswahlGlobalAbbruch.abort();
      textAuswahlGlobalAbbruch = null;
      textAuswahlZeigerUnten = false;
    }
  }, { once: true });
  return abbruch;
}

function baueDokumentHandle(eintrag: CacheEintrag, beiSchliessen: () => void): PdfDokument {
  const { pdfjs, dokument, seitenCache } = eintrag;

  // A canvas takes one render at a time: the running one is cancelled and awaited first.
  let laufend: { abbrechen: () => void; fertig: Promise<void> } | null = null;
  let vorrenderLaufend: { abbrechen: () => void; fertig: Promise<void> } | null = null;
  const ausschnittTasks = new Set<{ cancel: () => void }>();
  let geschlossen = false;
  let geschuetzteSeiten = new Set<number>();
  let aktuellesWerkzeug: PdfWerkzeug = "aus";
  let werkzeugGen = 0;
  let aktuelleMarkerFarbe: string | null = null;
  // "seite:werkzeug" already reported: each is logged once per opening, not with every save.
  const gemeldet = new Set<string>();
  const eigeneHoerer = new Set<() => void>();

  type SeiteEbenen = {
    blatt: HTMLElement;
    textDiv: HTMLDivElement;
    malDiv: HTMLDivElement;
    editorDiv: HTMLDivElement;
    textLayer: InstanceType<PdfJs["TextLayer"]>;
    drawLayer: InstanceType<PdfJs["DrawLayer"]>;
    editorLayer: InstanceType<PdfJs["AnnotationEditorLayer"]>;
    auswahlAbbruch: AbortController;
  };
  const bus = ereignisBus();
  const ebenen = new Map<number, SeiteEbenen>();
  let manager: InstanceType<PdfJs["AnnotationEditorUIManager"]> | null = null;
  let letzterMassstab = 0;
  let messCtx: CanvasRenderingContext2D | null | undefined;
  const messKontext = () => {
    if (messCtx === undefined) {
      messCtx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    }
    return messCtx;
  };

  function editorModus(w: PdfWerkzeug) {
    return w === "marker"
      ? pdfjs.AnnotationEditorType.HIGHLIGHT
      : w === "stift"
        ? pdfjs.AnnotationEditorType.INK
        : pdfjs.AnnotationEditorType.NONE;
  }

  function seiteEntfernen(seite: number) {
    const ebene = ebenen.get(seite);
    if (!ebene) return;
    ebenen.delete(seite);
    manager?.commitOrRemove();
    ebene.auswahlAbbruch.abort();
    ebene.textLayer.cancel();
    ebene.editorLayer.destroy();
    ebene.drawLayer.destroy();
    ebene.textDiv.remove();
    ebene.malDiv.remove();
    ebene.editorDiv.remove();
    const rest = ebenen.keys().next().value;
    if (rest !== undefined) bus.dispatch("pagechanging", { pageNumber: rest });
  }

  async function baueEbenen(
    seite: number,
    blatt: HTMLElement,
    page: Awaited<ReturnType<typeof dokument.getPage>>,
    viewport: ReturnType<typeof page.getViewport>,
    basisBreite: number,
    signal: AbortSignal,
  ) {
    for (const [s, eb] of [...ebenen]) {
      if (s === seite || eb.blatt === blatt) seiteEntfernen(s);
    }

    const userUnit = viewport.userUnit || 1;
    blatt.dataset.basisBreite = String(basisBreite);
    blatt.style.setProperty("--user-unit", String(userUnit));
    blatt.style.setProperty("--total-scale-factor", "calc(var(--scale-factor, 1) * var(--user-unit))");
    blatt.style.setProperty("--scale-round-x", "1px");
    blatt.style.setProperty("--scale-round-y", "1px");
    blatt.style.setProperty("--scale-factor", String(viewport.scale));

    if (!manager) {
      const behaelter = blatt.closest<HTMLElement>(".pdf-flaeche") ?? blatt;
      manager = new pdfjs.AnnotationEditorUIManager(
        behaelter,
        behaelter,
        null,
        null,
        null,
        null,
        bus,
        dokument,
        null,
        // pdf.js throws in getNonHCMColorName when creating a highlight unless highlightColors is set.
        "yellow=#FFFF98,green=#53FFBC,blue=#80EBFF,pink=#FFCBE6,red=#FF4F5F,yellow_HCM=#FFFFCC,green_HCM=#53FFBC,blue_HCM=#80EBFF,pink_HCM=#F6B8FF,red_HCM=#C50043",
        false,
        false,
        false,
        null,
        null,
        false,
      );
      if (aktuellesWerkzeug !== "aus") {
        void manager.updateMode(editorModus(aktuellesWerkzeug), null, true);
      }
      if (aktuelleMarkerFarbe) {
        manager.updateParams?.(pdfjs.AnnotationEditorParamsType.HIGHLIGHT_COLOR, aktuelleMarkerFarbe);
      }
    }
    const massstab = viewport.scale / pdfjs.PixelsPerInch.PDF_TO_CSS_UNITS;
    if (massstab !== letzterMassstab) {
      letzterMassstab = massstab;
      bus.dispatch("scalechanging", { scale: massstab });
    }

    const textDiv = document.createElement("div");
    textDiv.className = "textLayer";
    const textLayer = new pdfjs.TextLayer({
      // As a stream the text comes in small pieces: all of a dense page (1300 runs) at once blocks the app for half a second (0.8, F8).
      textContentSource: page.streamTextContent({ includeMarkedContent: true }),
      container: textDiv,
      viewport,
    });
    const beiTextAbbruch = () => textLayer.cancel();
    signal.addEventListener("abort", beiTextAbbruch, { once: true });
    try {
      await textLayer.render();
    } finally {
      signal.removeEventListener("abort", beiTextAbbruch);
    }
    if (signal.aborted) {
      textLayer.cancel();
      return;
    }
    // Keep textLayer dimensions 1:1 with .pdf-blatt / <canvas> without round(down, ...) subpixel drift at DPR 1.5 / zoom (#2409).
    const drehung = ((viewport.rotation ?? 0) % 360 + 360) % 360;
    if (drehung % 180 === 0) {
      textDiv.style.width = "100%";
      textDiv.style.height = "100%";
      if (drehung !== 0) textDiv.setAttribute("data-main-rotation", String(drehung));
    } else {
      textDiv.setAttribute("data-main-rotation", String(drehung));
      const raw = viewport.rawDims as { pageWidth?: number; pageHeight?: number } | undefined;
      if (raw?.pageWidth && raw?.pageHeight) {
        textDiv.style.width = `calc(var(--total-scale-factor) * ${raw.pageWidth}px)`;
        textDiv.style.height = `calc(var(--total-scale-factor) * ${raw.pageHeight}px)`;
      }
    }
    const ende = document.createElement("div");
    ende.className = "endOfContent";
    textDiv.append(ende);
    const auswahlAbbruch = bindeTextAuswahl(textDiv, ende);
    // Only the finished layer goes onto the page: while it grows there, every piece lays out and paints all of it again (F8).
    blatt.append(textDiv);

    // The strokes and highlights lie under text and editor layer, as in pdf.js's viewer: on top they
    // would catch the pointer, and the pen gets no move after the first point (0.6, T2, F32).
    // pdf_viewer.css positions DrawLayer SVGs (.highlight, .draw) only inside .canvasWrapper.
    const malDiv = document.createElement("div");
    malDiv.className = "canvasWrapper pdf-mal";
    textDiv.before(malDiv);
    const drawLayer = new pdfjs.DrawLayer({ pageIndex: seite - 1, textLayer: textDiv });
    drawLayer.setParent(malDiv);

    const editorDiv = document.createElement("div");
    editorDiv.className = "annotationEditorLayer";
    // pdf.js focuses a stroke it has just made; WebKitGTK then scrolls the pages by a screen
    // although it is in view (0.6, T2, F44). Once pdf.js is done, the view goes back.
    editorDiv.addEventListener("focusin", () => {
      const f = blatt.closest(".pdf-flaeche");
      if (!f) return;
      const { scrollTop, scrollLeft } = f;
      queueMicrotask(() => f.scrollTo({ top: scrollTop, left: scrollLeft }));
    });
    blatt.append(editorDiv);
    const editorLayer = new pdfjs.AnnotationEditorLayer({
      uiManager: manager,
      div: editorDiv,
      pageIndex: seite - 1,
      structTreeLayer: null as never,
      accessibilityManager: undefined,
      annotationLayer: undefined,
      drawLayer,
      // AnnotationEditorLayer expects `{ div }`; DrawLayer above expects the element directly.
      textLayer: { div: textDiv } as never,
      viewport: viewport.clone({ dontFlip: true }),
      l10n: { get: async (id: string) => id, translate: async () => {}, pause() {}, resume() {} } as never,
      mode: { value: editorModus(aktuellesWerkzeug) } as never,
      enabled: aktuellesWerkzeug !== "aus",
    });
    await editorLayer.render({ viewport });
    if (signal.aborted) {
      auswahlAbbruch.abort();
      editorLayer.destroy();
      drawLayer.destroy();
      textLayer.cancel();
      textDiv.remove();
      malDiv.remove();
      editorDiv.remove();
      return;
    }
    ebenen.set(seite, { blatt, textDiv, malDiv, editorDiv, textLayer, drawLayer, editorLayer, auswahlAbbruch });
    bus.dispatch("pagechanging", { pageNumber: seite });
  }

  function abbrechen() {
    laufend?.abbrechen();
    vorrenderLaufend?.abbrechen();
  }

  function seiteGeometrie(
    page: Awaited<ReturnType<typeof dokument.getPage>>,
    breite: number,
    bereich?: Bereich,
    aussenSkala = 1,
  ) {
    const basis = page.getViewport({ scale: 1 });
    const cssSkala = breite / basis.width;
    const { x, y, b, h } = bereich ?? { x: 0, y: 0, b: 1, h: 1 };
    let dichte = pdfRenderDichte(window.devicePixelRatio || 1, !!bereich, aussenSkala);
    const cssBreite = basis.width * cssSkala * b;
    const cssHoehe = basis.height * cssSkala * h;
    // Keep backing canvases within GPU texture limits on WebKitGTK/Chromium (cut-outs & zoomed board tiles).
    const maxKante = Math.max(cssBreite, cssHoehe) * dichte;
    if (maxKante > MAX_KANTE) {
      dichte = (dichte * MAX_KANTE) / maxKante;
    }
    const cssViewport = page.getViewport({ scale: cssSkala });
    const viewport = bereich ? page.getViewport({ scale: cssSkala * dichte }) : cssViewport;
    // Only the cut-out gets pixels: a narrow one would otherwise hold a whole page at its zoom (audit 0.6, finding 11).
    // round, not ceil: ceil can push a capped canvas past MAX_KANTE; CSS width rounds up so nothing is cut (#1904).
    const canvasBreite = Math.max(1, Math.round(cssBreite * dichte));
    const canvasHoehe = Math.max(1, Math.round(cssHoehe * dichte));
    // For full pages, map CSS viewport exactly onto integer backing pixels so canvas and textLayer align at DPR 1.5 / zoom (#2409).
    const transform = bereich
      ? [1, 0, 0, 1, -x * viewport.width, -y * viewport.height]
      : [canvasBreite / cssBreite, 0, 0, canvasHoehe / cssHoehe, 0, 0];
    return { basis, dichte, cssBreite, cssViewport, viewport, canvasBreite, canvasHoehe, transform };
  }

  return {
    seiten: dokument.numPages,
    werkzeug(w) {
      werkzeugGen++;
      aktuellesWerkzeug = w;
      if (manager) void manager.updateMode(editorModus(w), null, true);
    },
    markerFarbe(farbe) {
      aktuelleMarkerFarbe = farbe;
      manager?.updateParams?.(pdfjs.AnnotationEditorParamsType.HIGHLIGHT_COLOR, farbe);
    },
    async markiereAuswahl(farbe) {
      aktuelleMarkerFarbe = farbe;
      if (geschlossen || !manager) return;
      const gen = werkzeugGen;
      const vorher = aktuellesWerkzeug;
      if (vorher !== "marker") {
        await manager.updateMode(pdfjs.AnnotationEditorType.HIGHLIGHT, null, true);
        if (geschlossen || werkzeugGen !== gen) return;
      }
      manager.updateParams(pdfjs.AnnotationEditorParamsType.HIGHLIGHT_COLOR, farbe);
      manager.highlightSelection("floating_button");
      if (vorher !== "marker") {
        await manager.updateMode(editorModus(vorher), null, true);
      }
    },
    async speichere() {
      manager?.endCurrentEditing();
      if (!eintrag.geaendert) return null;
      const werte = (dokument.annotationStorage.serializable.map?.values() ?? []) as Iterable<{
        annotationType?: number;
        pageIndex?: number;
      }>;
      const neu = new Map<string, PdfGezeichnet>();
      for (const { annotationType: typ, pageIndex } of werte) {
        const werkzeug =
          typ === pdfjs.AnnotationEditorType.HIGHLIGHT ? "marker" : typ === pdfjs.AnnotationEditorType.INK ? "stift" : null;
        const schluessel = `${pageIndex}:${werkzeug}`;
        if (werkzeug && pageIndex !== undefined && !gemeldet.has(schluessel)) {
          neu.set(schluessel, { seite: pageIndex + 1, werkzeug });
        }
      }
      const daten = await dokument.saveDocument();
      eintrag.geaendert = false;
      for (const k of neu.keys()) gemeldet.add(k);
      return {
        daten,
        gezeichnet: [...neu.values()],
        gescheitert() {
          eintrag.geaendert = true;
          for (const k of neu.keys()) gemeldet.delete(k);
        },
      };
    },
    seiteEntfernen,
    gliederung: () => gliederungAus(dokument as unknown as MitGliederung),
    links: async (seite) => linksAus(dokument as unknown as MitZiel & { numPages: number }, (await dokument.getPage(seite)) as unknown as MitLinks),
    abbrechen,
    schuetzeSeiten(seiten) {
      geschuetzteSeiten = new Set(seiten);
    },
    beiAenderung(fn) {
      eigeneHoerer.add(fn);
      eintrag.aenderungHoerer.add(fn);
      return () => {
        eigeneHoerer.delete(fn);
        eintrag.aenderungHoerer.delete(fn);
      };
    },
    schliesse() {
      if (geschlossen) return;
      geschlossen = true;
      werkzeugGen++;
      geschuetzteSeiten.clear();
      abbrechen();
      for (const task of ausschnittTasks) task.cancel();
      ausschnittTasks.clear();
      for (const fn of eigeneHoerer) eintrag.aenderungHoerer.delete(fn);
      eigeneHoerer.clear();
      for (const s of [...ebenen.keys()]) seiteEntfernen(s);
      manager?.destroy();
      manager = null;
      beiSchliessen();
    },
    async legeAuf(daten) {
      manager?.endCurrentEditing();
      const { aufgabe: andere } = await oeffne(daten);
      try {
        const frisch = await andere.promise;
        // Serialized editors are plain values: the other document saves them as its own new annotations.
        for (const [k, v] of dokument.annotationStorage.serializable.map ?? []) frisch.annotationStorage.setValue(k, v);
        // Every stroke so far is in the merged copy; keep later edits dirty and restore on save failure.
        const vorher = eintrag.geaendert;
        eintrag.geaendert = false;
        try {
          return await frisch.saveDocument();
        } catch (e) {
          eintrag.geaendert ||= vorher;
          throw e;
        }
      } finally {
        void andere.destroy();
      }
    },
    async stuecke(seite) {
      const page = await dokument.getPage(seite);
      const inhalt = await page.getTextContent();
      const items = inhalt.items.flatMap((t) => ("str" in t ? [t] : []));
      // shortcut: measured in the generic family pdf.js names, not the PDF's own font; close enough to cut a word out of a run.
      return stueckeAus(items, page.getViewport({ scale: 1 })).map((s, i) => {
        const familie = inhalt.styles[items[i].fontName]?.fontFamily ?? "sans-serif";
        return cacheEnden(s, () => {
          const g = messKontext();
          return g ? enden(g, s.str, familie) : undefined;
        });
      });
    },
    vorrendern(seite, breite, aussenSkala = 1) {
      if (geschlossen || seite < 1 || seite > dokument.numPages || breite <= 0 || typeof document === "undefined") {
        return Promise.resolve();
      }
      const dichte = pdfRenderDichte(window.devicePixelRatio || 1, false, aussenSkala);
      const schluessel = seitenCacheSchluessel(seite, breite, dichte);
      const vorhanden = seitenCache.get(schluessel);
      if (vorhanden) {
        seitenCache.delete(schluessel);
        seitenCache.set(schluessel, vorhanden);
        return Promise.resolve();
      }

      vorrenderLaufend?.abbrechen();
      const vorher = Promise.all([
        laufend?.fertig.catch(() => {}) ?? Promise.resolve(),
        vorrenderLaufend?.fertig.catch(() => {}) ?? Promise.resolve(),
      ]);
      let abgebrochen = false;
      let render: { cancel: () => void } | null = null;
      let offscreen: HTMLCanvasElement | null = null;
      const gibOffscreenFrei = () => {
        if (!offscreen) return;
        offscreen.width = 0;
        offscreen.height = 0;
        offscreen = null;
      };
      const fertig = vorher
        .then(async () => {
          if (abgebrochen || geschlossen || seitenCache.has(schluessel)) return;
          const page = await dokument.getPage(seite);
          if (abgebrochen || geschlossen) return;
          const geo = seiteGeometrie(page, breite, undefined, aussenSkala);
          const geoSchluessel = seitenCacheSchluessel(seite, breite, geo.dichte);
          if (seitenCache.has(geoSchluessel)) return;
          offscreen = document.createElement("canvas");
          offscreen.width = geo.canvasBreite;
          offscreen.height = geo.canvasHoehe;
          const task = page.render({
            canvas: offscreen,
            viewport: geo.viewport,
            transform: geo.transform,
          });
          render = task;
          await task.promise;
          if (abgebrochen || geschlossen) {
            gibOffscreenFrei();
            return;
          }
          const fertigCanvas = offscreen;
          offscreen = null;
          speichereSeiteImCache(
            seitenCache,
            geoSchluessel,
            seite,
            fertigCanvas,
            Math.ceil(geo.cssBreite),
            false,
            geschuetzteSeiten,
          );
        })
        .catch((e: unknown) => {
          gibOffscreenFrei();
          if (abgebrochen || geschlossen || istAbbruchFehler(e)) return;
          throw e;
        });
      vorrenderLaufend = {
        fertig,
        abbrechen: () => {
          abgebrochen = true;
          render?.cancel();
        },
      };
      return fertig;
    },
    zeichne(seite, canvas, breite, bereich, aussenSkala = 1) {
      if (geschlossen) return Promise.resolve();
      laufend?.abbrechen();
      vorrenderLaufend?.abbrechen();
      const vorher = laufend?.fertig ?? Promise.resolve();
      const abbruch = new AbortController();
      let render: { cancel: () => void } | null = null;
      const fertig = vorher
        .catch(() => {})
        .then(async () => {
          if (abbruch.signal.aborted || geschlossen) return;
          const page = await dokument.getPage(seite);
          if (abbruch.signal.aborted || geschlossen) return;
          const geo = seiteGeometrie(page, breite, bereich, aussenSkala);
          const cacheKey = !bereich ? seitenCacheSchluessel(seite, breite, geo.dichte) : null;
          const treffer = cacheKey ? seitenCache.get(cacheKey) : undefined;
          const zielCtx = treffer ? canvas.getContext("2d") : null;
          if (treffer && zielCtx && cacheKey) {
            // Touch LRU order and blit pre-rendered bitmap onto the visible canvas without re-rendering.
            seitenCache.delete(cacheKey);
            seitenCache.set(cacheKey, treffer);
            canvas.width = treffer.canvas.width;
            canvas.height = treffer.canvas.height;
            canvas.style.width = `${treffer.cssBreite}px`;
            zielCtx.drawImage(treffer.canvas, 0, 0);
          } else {
            canvas.width = geo.canvasBreite;
            canvas.height = geo.canvasHoehe;
            canvas.style.width = `${Math.ceil(geo.cssBreite)}px`;
            const task = page.render({
              canvas,
              viewport: geo.viewport,
              transform: geo.transform,
            });
            render = task;
            await task.promise;
            if (abbruch.signal.aborted || geschlossen) return;
            if (cacheKey) {
              speichereSeiteImCache(
                seitenCache,
                cacheKey,
                seite,
                canvas,
                Math.ceil(geo.cssBreite),
                true,
                geschuetzteSeiten,
              );
            }
          }
          if (abbruch.signal.aborted || geschlossen) return;
          const blatt = canvas.parentElement;
          if (blatt?.classList.contains("pdf-blatt")) {
            await baueEbenen(seite, blatt, page, geo.cssViewport, geo.basis.width, abbruch.signal);
          }
        })
        .catch((e: unknown) => {
          if (abbruch.signal.aborted || geschlossen || istAbbruchFehler(e)) return;
          throw e;
        });
      laufend = {
        fertig,
        abbrechen: () => {
          if (abbruch.signal.aborted) return;
          abbruch.abort();
          render?.cancel();
        },
      };
      return fertig;
    },
    async zeichneAusschnitt(seite, canvas, breite, bereich, aussenSkala = 1) {
      if (geschlossen) return;
      const page = await dokument.getPage(seite);
      if (geschlossen) return;
      const geo = seiteGeometrie(page, breite, bereich, aussenSkala);
      canvas.width = geo.canvasBreite;
      canvas.height = geo.canvasHoehe;
      canvas.style.width = `${Math.ceil(geo.cssBreite)}px`;
      const task = page.render({
        canvas,
        viewport: geo.viewport,
        transform: geo.transform,
      });
      ausschnittTasks.add(task);
      try {
        await task.promise;
      } catch (e: unknown) {
        if (geschlossen || istAbbruchFehler(e)) return;
        throw e;
      } finally {
        ausschnittTasks.delete(task);
      }
    },
  };
}
